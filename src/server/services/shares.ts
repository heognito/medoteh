import {
  MAX_SHARES,
  type HandbookList,
  type HandbookMailInput,
  type SharePermissions,
  type ShareInput,
  type ShareList,
  type ShareUpdate,
} from "../../contract/share.ts";
import { localDay } from "../../domain/schedule.ts";
import { SHARE_ITEMS } from "../../domain/sharing.ts";
import { limitAttempts } from "../attempt-limiter.ts";
import { getDatabase, type AppDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { findNotificationSettings } from "../repositories/notification-settings.ts";
import { insertNotification } from "../repositories/notifications.ts";
import { findPrescription } from "../repositories/prescriptions.ts";
import * as repository from "../repositories/shares.ts";
import { findUserByLoginName, type UserRow } from "../repositories/users.ts";
import type { RequestOrigin } from "../request-origin.ts";
import { accessToNew, listActiveGrants, mayKeepMailing, presentEditable } from "./access.ts";
import { audit } from "./sessions.ts";

/** 相手の名前を続けて間違えてよい回数。アカウントがあるかを、名前を変えながら探られないようにする（S-33）。 */
const MAX_NAME_FAILURES = 5;

/** 権限を応答の形に直す。行がない項目は、許可していない。 */
const presentPermissions = (permissions: repository.SharePermissions): SharePermissions => ({
  ...(Object.fromEntries(SHARE_ITEMS.map((item) => [item, permissions[item] ?? "none"])) as SharePermissions),
  // 内容を見せない共有は作れないので、必ずある。
  content: permissions.content ?? "view",
});

/** 許可した項目だけを残す。 */
const grantedOnly = (permissions: SharePermissions) =>
  Object.fromEntries(
    Object.entries(permissions).filter(([, level]) => level !== "none"),
  ) as repository.SharePermissions;

/** 自分が作った共有と、範囲に選べるものを返す。 */
export function listShares({ id, timeZone }: UserRow): ShareList {
  const db = getDatabase();
  const today = localDay(new Date(), timeZone);
  return {
    shares: repository.listOwnGrants(db, id).map((grant) => ({
      id: grant.id,
      loginName: grant.viewerLoginName,
      whole: grant.whole,
      ...grant.targets,
      fromDay: grant.fromDay,
      toDay: grant.toDay,
      permissions: presentPermissions(grant.permissions),
      deletable: grant.deletable,
      mail: grant.mail,
      expiresOn: grant.expiresOn,
      expired: grant.expiresOn !== null && grant.expiresOn < today,
    })),
    choices: repository.listScopeChoices(db, id),
  };
}

/**
 * 範囲と権限を保存する。
 * @throws {AppError} 自分のものでない記録、病気・症状、医療機関があれば `invalid_request`
 */
function saveDetails(db: Executor, ownerId: number, shareId: number, input: ShareUpdate): void {
  const choices = repository.listScopeChoices(db, ownerId);
  const includes = (own: readonly { id: number }[], ids: readonly number[]) =>
    ids.every((id) => own.some((item) => item.id === id));
  // 他人のものを指せると、その ID があるかを探れるうえ、範囲の意味も壊れる。
  const valid =
    includes(choices.conditions, input.conditionIds) &&
    includes(choices.institutions, input.institutionIds) &&
    input.prescriptionIds.every((id) => findPrescription(db, id)?.prescription.userId === ownerId);
  if (!valid) throw new AppError("invalid_request");
  repository.replaceDetails(
    db,
    shareId,
    {
      prescriptionIds: [...new Set(input.prescriptionIds)],
      conditionIds: [...new Set(input.conditionIds)],
      institutionIds: [...new Set(input.institutionIds)],
    },
    grantedOnly(input.permissions),
  );
}

const valuesOf = ({ whole, fromDay, toDay, expiresOn, deletable, mail }: ShareUpdate) => ({
  whole,
  fromDay,
  toDay,
  expiresOn,
  deletable,
  mail,
});

/**
 * 自分の記録を、ほかの利用者に共有する。相手の承認は求めない（ADR-0018）。
 * @throws {AppError} 使える相手がいなければ `share_user_not_found`、続けて間違えたら `too_many_attempts`、
 *   自分を選ぶか、範囲が正しくないか、多すぎれば `invalid_request`
 */
export async function createShare({ id: ownerId }: UserRow, input: ShareInput, origin: RequestOrigin): Promise<void> {
  const db = getDatabase();
  let viewer: UserRow | undefined;
  const found = await limitAttempts(`share:${ownerId}`, MAX_NAME_FAILURES, async () => {
    viewer = findUserByLoginName(db, input.loginName);
    // 停止中と削除済みを、ないものと区別して伝えない。
    return viewer !== undefined && viewer.disabledAt === null && viewer.deletedAt === null;
  });
  if (!found || !viewer) throw new AppError("share_user_not_found");
  const viewerId = viewer.id;
  if (viewerId === ownerId) throw new AppError("invalid_request");
  db.transaction(
    (tx) => {
      if (repository.listOwnGrants(tx, ownerId).length >= MAX_SHARES) throw new AppError("invalid_request");
      const id = repository.insertGrant(tx, { ...valuesOf(input), ownerId, viewerId, createdAt: new Date() });
      saveDetails(tx, ownerId, id, input);
      audit(tx, "share_created", ownerId, ownerId, origin);
    },
    { behavior: "immediate" },
  );
}

/**
 * 受けた人の、ある共有からの薬の知らせを止め、画面とメールで伝えられるようにする（ADR-0019）。
 * 黙って止めると、飲む時刻の知らせに頼っている人が、来ないことに気づけない。
 */
function stopMail(db: Executor, { id, viewerId, ownerId, ownerLoginName }: repository.MailingGrant, now: Date): void {
  repository.setMailedSince(db, id, null);
  // 共有がなくなると表示名も消えるので、今の名前を写しておく。
  const name = repository.listShareNames(db, viewerId).get(ownerId) ?? ownerLoginName;
  const stopId = repository.replaceMailStop(db, { viewerId, ownerId, name, stoppedAt: now });
  if (findNotificationSettings(db, viewerId)?.enabledAt) {
    insertNotification(db, { userId: viewerId, kind: "share_stopped", stopId, dueAt: now, nextAttemptAt: now });
  }
}

/**
 * 許可の取り消し、期限切れ、持ち主のアカウントの停止で、続けられなくなった薬の知らせを止める。
 * もう一度許可されても、受けた人が自分で ON にするまで再開しない。何度呼んでもよい。
 */
export function stopEndedMails(database: AppDatabase, now: Date): void {
  database.transaction((tx) => stopEnded(tx, now), { behavior: "immediate" });
}

/** {@link stopEndedMails} を、ほかの変更と同じトランザクションの中で行う。 */
function stopEnded(db: Executor, now: Date): void {
  for (const grant of repository.listMailingGrants(db)) {
    if (!mayKeepMailing(grant, now)) stopMail(db, grant, now);
  }
}

/**
 * 自分が作った共有の、範囲、権限、期限を変える。
 * @throws {AppError} `not_found`。範囲が正しくなければ `invalid_request`
 */
export function updateShare({ id: ownerId }: UserRow, id: number, input: ShareUpdate, origin: RequestOrigin): void {
  getDatabase().transaction(
    (tx) => {
      if (!repository.updateGrant(tx, ownerId, id, valuesOf(input))) throw new AppError("not_found");
      saveDetails(tx, ownerId, id, input);
      stopEnded(tx, new Date());
      audit(tx, "share_changed", ownerId, ownerId, origin);
    },
    { behavior: "immediate" },
  );
}

/** 共有が 1 つも残っていなければ、相手が付けた表示名も消す。 */
function forgetName(db: Executor, viewerId: number, ownerId: number): void {
  if (!repository.hasGrantBetween(db, viewerId, ownerId)) repository.saveShareName(db, viewerId, ownerId, null);
}

/**
 * 自分が作った共有をやめる。相手は、すぐに見られなくなる。
 * @throws {AppError} `not_found`
 */
export function deleteShare({ id: ownerId }: UserRow, id: number, origin: RequestOrigin): void {
  getDatabase().transaction(
    (tx) => {
      const mailing = repository.listMailingGrants(tx).find((grant) => grant.id === id && grant.ownerId === ownerId);
      if (mailing) stopMail(tx, mailing, new Date());
      const viewerId = repository.deleteGrant(tx, ownerId, id);
      if (viewerId === undefined) throw new AppError("not_found");
      forgetName(tx, viewerId, ownerId);
      audit(tx, "share_removed", ownerId, ownerId, origin);
    },
    { behavior: "immediate" },
  );
}

/** 共有を受けて、今見られる手帳と、止まった薬の知らせを返す。範囲や期限は、相手に知らせない。 */
export function listHandbooks(viewerId: number): HandbookList {
  const db = getDatabase();
  const names = repository.listShareNames(db, viewerId);
  const grants = Map.groupBy(listActiveGrants(db, viewerId), ({ ownerId }) => ownerId);
  const handbooks = [...grants].map(([id, received]) => {
    const access = accessToNew(received);
    return {
      id,
      loginName: received[0]!.ownerLoginName,
      name: names.get(id) ?? null,
      // 居場所の手がかりになるので、時刻を見せる相手にだけ渡す。
      timeZone: received.some(({ permissions }) => permissions.schedule) ? received[0]!.ownerTimeZone : null,
      newRecord: access && presentEditable(access),
      mails: received.map(({ id, createdAt, mail, mailedSince }) => ({
        id,
        sharedAt: createdAt.toISOString(),
        allowed: mail !== "none",
        named: mail === "with_names",
        enabled: mailedSince !== null,
      })),
    };
  });
  const mailStops = repository
    .listMailStops(db, viewerId)
    .map(({ id, name, stoppedAt }) => ({ id, name, stoppedAt: stoppedAt.toISOString() }));
  return { handbooks, mailStops };
}

/**
 * ほかの人から受けて、今使える共有を返す。
 * @throws {AppError} 1 つもなければ `not_found`。共有がないことを、その人がいないことと区別して伝えない
 */
export function requireReceived(db: Executor, viewerId: number, ownerId: number): repository.Grant[] {
  const grants = listActiveGrants(db, viewerId).filter((grant) => grant.ownerId === ownerId);
  if (grants.length === 0) throw new AppError("not_found");
  return grants;
}

/**
 * 持ち主に表示名を付けるか、消す（R-49）。持ち主には見せない。
 * @throws {AppError} `not_found`
 */
export function renameHandbook(viewerId: number, ownerId: number, name: string | null): void {
  getDatabase().transaction(
    (tx) => {
      requireReceived(tx, viewerId, ownerId);
      repository.saveShareName(tx, viewerId, ownerId, name);
    },
    { behavior: "immediate" },
  );
}

/**
 * 受けた共有 1 件の、薬の知らせを ON か OFF にする（R-35c）。
 * @throws {AppError} 今使える共有でなければ `not_found`、持ち主が許していないのに ON にしようとすれば `forbidden`
 */
export function setHandbookMail(viewerId: number, ownerId: number, { share, enabled }: HandbookMailInput): void {
  getDatabase().transaction(
    (tx) => {
      const grant = requireReceived(tx, viewerId, ownerId).find(({ id }) => id === share);
      if (!grant) throw new AppError("not_found");
      if (!enabled) {
        repository.setMailedSince(tx, share, null);
        return;
      }
      if (grant.mail === "none") throw new AppError("forbidden");
      // 続けて押しても、知らせ始める時点を後ろにずらさない。
      if (grant.mailedSince === null) repository.setMailedSince(tx, share, new Date());
      repository.deleteMailStopOf(tx, viewerId, ownerId);
    },
    { behavior: "immediate" },
  );
}

/**
 * 薬の知らせが止まったことを、確かめたものとして画面から消す。まだ送っていないメールも、一緒に取りやめる。
 * @throws {AppError} `not_found`
 */
export function dismissMailStop(viewerId: number, id: number): void {
  if (!repository.deleteMailStop(getDatabase(), viewerId, id)) throw new AppError("not_found");
}

/**
 * ある人から受けた共有を、自分からすべて外す。持ち主の履歴にも残す。
 * @throws {AppError} `not_found`
 */
export function leaveHandbook(viewerId: number, ownerId: number, origin: RequestOrigin): void {
  getDatabase().transaction(
    (tx) => {
      requireReceived(tx, viewerId, ownerId);
      repository.deleteReceivedGrants(tx, viewerId, ownerId);
      forgetName(tx, viewerId, ownerId);
      // 持ち主の履歴に、相手の接続元と端末を見せない。
      audit(tx, "share_left", viewerId, ownerId, { address: "", device: "" });
      audit(tx, "share_left", viewerId, viewerId, origin);
    },
    { behavior: "immediate" },
  );
}
