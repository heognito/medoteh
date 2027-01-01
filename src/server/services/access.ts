import { localDay } from "../../domain/schedule.ts";
import { SHARE_ITEMS, type ShareItem } from "../../domain/sharing.ts";
import type { Executor } from "../db/client.ts";
import type { PrescriptionRow } from "../repositories/prescriptions.ts";
import { listReceivedGrants, type Grant, type MailingGrant } from "../repositories/shares.ts";

/** 共有で権限を分ける項目。 */
export type AccessItem = ShareItem;

/** 権限の強さ。右ほど広い。 */
const LEVELS = ["none", "view", "edit"] as const;
type AccessLevel = (typeof LEVELS)[number];

/** 1 件の記録に対する、項目ごとの権限と、ごみ箱に入れてよいか（R-46）。 */
export type Access = Readonly<Record<AccessItem, AccessLevel>> & { readonly deletable: boolean };

/** 購入、中止、時刻の場所を変えるのに要る項目。どれも、処方の内容、予定、残量のすべてに関わる。 */
export const MANAGED_ITEMS = ["content", "schedule", "stock"] as const satisfies readonly AccessItem[];

/** 記録の持ち主だけで決まる権限に使う列。 */
interface RecordOwnership {
  readonly userId: number;
  readonly deletedAt: Date | null;
}

/** すべての項目を、同じ決め方で埋める。 */
const accessBy = (levelOf: (item: AccessItem) => AccessLevel, deletable: boolean): Access => ({
  ...(Object.fromEntries(SHARE_ITEMS.map((item) => [item, levelOf(item)])) as Record<AccessItem, AccessLevel>),
  deletable,
});

/** 共有の期限が過ぎていないか。期限は、持ち主のいる場所の日付で決める。 */
const isCurrent = ({ expiresOn, ownerTimeZone }: Pick<Grant, "expiresOn" | "ownerTimeZone">, now: Date): boolean =>
  expiresOn === null || localDay(now, ownerTimeZone) <= expiresOn;

/**
 * 今使える、受け取った共有を返す。
 * 停止中か、削除したアカウントからの共有は使えない。
 */
export const listActiveGrants = (db: Executor, viewerId: number, now = new Date()): Grant[] =>
  listReceivedGrants(db, viewerId).filter((grant) => isCurrent(grant, now));

/** 受けた人が ON にしている薬の知らせを、続けてよいか（ADR-0019）。持ち主の許可と、共有が使えることの両方が要る。 */
export const mayKeepMailing = (grant: MailingGrant, now: Date): boolean =>
  grant.mail !== "none" && grant.ownerUsable && isCurrent(grant, now);

/** 複数の共有を合わせた権限。項目ごとに最も広いものを使う。 */
const combine = (grants: readonly Grant[]): Access =>
  accessBy(
    (item) => LEVELS.findLast((level) => grants.some(({ permissions }) => permissions[item] === level)) ?? "none",
    grants.some(({ deletable }) => deletable),
  );

/**
 * 持ち主の手帳に足す記録への権限。足せなければ `null`。
 *
 * 足した記録が必ず自分にも見えるように、範囲と日付に制限のない共有だけで決める。
 * 範囲を絞った共有でも足せるようにすると、足したとたんに見えなくなる記録ができる。
 * @param grants 1 人の持ち主から受けた、今使える共有
 */
export function accessToNew(grants: readonly Grant[]): Access | null {
  const access = combine(grants.filter(({ whole, fromDay, toDay }) => whole && fromDay === null && toDay === null));
  return canEdit(access, "content") ? access : null;
}

/** 記録が共有の範囲に入るか（R-43）。日付のない記録は、日付で絞った共有には入れない。 */
function covers(grant: Grant, { prescription, recordedOn, conditionIds, medications }: PrescriptionRow): boolean {
  const { fromDay, toDay, targets } = grant;
  if (fromDay !== null && (recordedOn === null || recordedOn < fromDay)) return false;
  if (toDay !== null && (recordedOn === null || recordedOn > toDay)) return false;
  if (grant.whole) return true;
  // 市販薬を買った店も、医療機関に含める。
  const places = [prescription.hospitalId, prescription.pharmacyId, ...medications.map(({ shopId }) => shopId)];
  return (
    targets.prescriptionIds.includes(prescription.id) ||
    targets.conditionIds.some((id) => conditionIds.includes(id)) ||
    targets.institutionIds.some((id) => places.includes(id))
  );
}

/**
 * 記録に対する権限を決める関数を作る。記録を返す、または変えるすべての処理は、必ずここを通す（ADR-0018）。
 *
 * 本人にはすべてを、共有の相手には許可された項目だけを許す。複数の共有に当てはまれば、項目ごとに最も広い権限を使う。
 * 管理者かどうかは、判断に使わない（R-41）。
 *
 * ごみ箱の記録は、持ち主にも許可しない。予定、通知、共有のどの処理からも漏れなく外すためである（R-45）。
 * ごみ箱の中を扱う処理だけは、{@link ownsTrashed} を使う。
 *
 * 受け取った共有は、他人の記録を初めて調べるときに 1 回だけ読む。1 つの要求の中で使い、使い回さない。
 * @param viewerId 操作している利用者
 */
export function accessResolver(db: Executor, viewerId: number): (row: PrescriptionRow) => Access {
  let received: Grant[] | undefined;
  return (row) => {
    const { userId, deletedAt } = row.prescription;
    if (deletedAt !== null) return accessBy(() => "none", false);
    if (userId === viewerId) return accessBy(() => "edit", true);
    received ??= listActiveGrants(db, viewerId);
    return combine(received.filter((grant) => grant.ownerId === userId && covers(grant, row)));
  };
}

/** 記録の薬を、メールで知らせてよい範囲。 */
export interface MailAccess {
  readonly access: Access;
  /** 薬の名前を載せてよいか。 */
  readonly named: boolean;
  /** 知らせ始めた時点。これより前の回は知らせない。自分の記録では `null`。 */
  readonly since: Date | null;
}

/**
 * 記録の薬をメールで知らせてよいかを決める関数を作る（R-35c）。知らせてはいけない記録には `null` を返す。
 *
 * 持ち主が許し、受けた人が ON にした共有だけで決める。画面で見られても、知らせを許していない共有の分は加えない。
 * @param viewerId メールを受け取る利用者
 */
export function mailAccessResolver(
  db: Executor,
  viewerId: number,
  now: Date,
): (row: PrescriptionRow) => MailAccess | null {
  const mailing = listActiveGrants(db, viewerId, now).flatMap((grant) =>
    grant.mail !== "none" && grant.mailedSince !== null ? [{ grant, since: grant.mailedSince }] : [],
  );
  return (row) => {
    const { userId, deletedAt } = row.prescription;
    if (deletedAt !== null) return null;
    if (userId === viewerId) return { access: accessBy(() => "edit", true), named: true, since: null };
    const covering = mailing.filter(({ grant }) => grant.ownerId === userId && covers(grant, row));
    if (covering.length === 0) return null;
    return {
      access: combine(covering.map(({ grant }) => grant)),
      named: covering.some(({ grant }) => grant.mail === "with_names"),
      since: new Date(Math.min(...covering.map(({ since }) => since.getTime()))),
    };
  };
}

/** 1 件の記録に対する権限を決める。{@link accessResolver} を参照。 */
export const resolveAccess = (db: Executor, viewerId: number, row: PrescriptionRow): Access =>
  accessResolver(db, viewerId)(row);

/** ごみ箱の記録の持ち主か。元に戻すことと完全に消すことは、共有相手にも管理者にも許可しない（R-46）。 */
export function ownsTrashed(viewerId: number, record: RecordOwnership): boolean {
  return record.userId === viewerId && record.deletedAt !== null;
}

/**
 * QR の原文を見られるか（R-24a）。
 * 氏名や住所も入るので、共有の項目に加えず、本人だけに許可する。
 */
export function canViewOriginal(viewerId: number, record: RecordOwnership): boolean {
  return record.userId === viewerId && record.deletedAt === null;
}

/** 項目を閲覧できるか。 */
export function canView(access: Access, item: AccessItem): boolean {
  return access[item] !== "none";
}

/** 指定した項目を、すべて編集できるか。 */
export function canEdit(access: Access, ...items: AccessItem[]): boolean {
  return items.every((item) => access[item] === "edit");
}

/** 薬の購入と中止を記録できるか。 */
export const canManage = (access: Access): boolean => canEdit(access, ...MANAGED_ITEMS);

/** 画面に伝える、編集できる項目と、購入や中止を記録できるか。 */
export const presentEditable = (access: Access) => ({
  edit: SHARE_ITEMS.filter((item) => canEdit(access, item)),
  manage: canManage(access),
});
