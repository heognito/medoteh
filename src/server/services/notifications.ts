import { automaticDailyAmount, doseDay } from "../../domain/schedule.ts";
import type { AppDatabase, Executor } from "../db/client.ts";
import {
  composeAccount,
  composeDoses,
  composeLowStock,
  composeShareStopped,
  type MailedHandbook,
  type MailMedication,
} from "../mail/text.ts";
import type { MailMessage } from "../mail/send.ts";
import * as repository from "../repositories/notifications.ts";
import type { NotificationRow, Recipient } from "../repositories/notifications.ts";
import { listPrescriptions } from "../repositories/prescriptions.ts";
import { listMailStops, listShareNames } from "../repositories/shares.ts";
import {
  AS_NEEDED_KEY,
  findTracking,
  listDosesOfDay,
  listTrackedMedications,
  sumDosesOf,
  type Tracking,
} from "../repositories/stock.ts";
import { canView, listActiveGrants, mailAccessResolver } from "./access.ts";
import { sendAndRecord } from "./notification-settings.ts";
import { stopEndedMails } from "./shares.ts";
import { clockOf, dosesOfDay, type DayDose, type Medication } from "./stock.ts";

const MINUTE_MS = 60_000;

/** 知らせることが起きてから、送るのをあきらめるまでの時間（R-36、ADR-0019）。 */
const LIFETIME_MS: Readonly<Record<NotificationRow["kind"], number>> = {
  doses: 60 * MINUTE_MS,
  low_stock: 24 * 60 * MINUTE_MS,
  account: 24 * 60 * MINUTE_MS,
  share_stopped: 24 * 60 * MINUTE_MS,
};

/** 送れなかった回数ごとの、次に試すまでの間隔（分）。続くほど広げる。 */
const RETRY_MINUTES = [1, 5, 15, 30, 60] as const;

/** 残量を数えている薬と、その状態。 */
interface Tracked {
  readonly medication: Medication;
  readonly tracking: Tracking;
}

/** 残量を数えていて、やめていない薬を返す。ごみ箱の記録と、削除したアカウントの薬は含めない。 */
function listTaking(db: Executor, userId: number): Tracked[] {
  const medications = listTrackedMedications(db, userId);
  const trackings = findTracking(
    db,
    medications.map(({ id }) => id),
  );
  return medications.flatMap((medication) => {
    const tracking = trackings.get(medication.id);
    return tracking && !tracking.stopped ? [{ medication, tracking }] : [];
  });
}

/** 知らせる 1 回分。 */
interface DueDose {
  readonly medicationId: number;
  readonly dose: DayDose;
}

/** もう飲んだと分かっているか、飲まないと決めた回か。 */
const isAnswered = ({ record }: DayDose): boolean =>
  Boolean(record && (record.taken || record.skipped || record.hold === "skipped"));

/**
 * 指定した期間に予定の時刻が来た、まだ飲んでいない回を返す。
 * @param after この時点は含めない
 * @param until この時点は含める
 */
function listDueDoses(db: Executor, userId: number, after: Date, until: Date, now: Date): DueDose[] {
  const clock = clockOf(db, userId);
  const taking = listTaking(db, userId);
  const ids = taking.map(({ medication }) => medication.id);
  // 「1 日の終わり」をまたぐ期間では、2 日分を調べる。
  return [...new Set([doseDay(after, clock), doseDay(until, clock)])].flatMap((day) => {
    const recorded = Map.groupBy(listDosesOfDay(db, ids, day), ({ medicationId }) => medicationId);
    return taking.flatMap(({ medication, tracking }) => {
      const { schedule } = tracking;
      const planned = (recorded.get(medication.id) ?? []).filter(({ doseKey }) => doseKey !== AS_NEEDED_KEY);
      // 数え始めるときに「もう飲んだ」と選んだ回は、知らせない。
      // 量を決めていない薬は反映の記録が残らないので、再開する前や、時刻を変える前の回も、ここで外す。
      const automatic = automaticDailyAmount(medication.dosage) !== null;
      const { createdAt, settledUntil } = schedule;
      const start = automatic || createdAt > settledUntil ? createdAt : settledUntil;
      return (
        dosesOfDay(clock, medication, tracking, planned, day, now)
          .filter(({ at }) => at > after && at <= until)
          .filter((dose) => !isAnswered(dose))
          // 数え直す前の予定で記録した回は、始まりより前でも、知らせる回である。
          .filter(({ at, record }) => (record && record.scheduleId !== schedule.id) || at > start)
          .map((dose) => ({ medicationId: medication.id, dose }))
      );
    });
  });
}

/** 残量が少ない薬を返す（R-35）。日数は受け取る人の設定で決める。飲み終わった薬は、もう飲まないので含めない。 */
function listLowStock(
  db: Executor,
  ownerId: number,
  { settings }: Recipient,
): (Tracked & { readonly daysLeft: number })[] {
  return listTaking(db, ownerId).flatMap(({ medication, tracking }) => {
    const daily = automaticDailyAmount(medication.dosage);
    if (daily === null || tracking.amount === 0) return [];
    const daysLeft = Math.floor(tracking.amount / daily);
    return daysLeft <= settings.lowStockDays ? [{ medication, tracking, daysLeft }] : [];
  });
}

/** 知らせる薬のある手帳。自分のものと、知らせを ON にした共有の持ち主のもの。 */
interface Source {
  readonly ownerId: number;
  /** ほかの人の手帳での、メールに書く名前とタイムゾーン。自分の手帳なら `null`。 */
  readonly handbook: MailedHandbook | null;
}

/** 今、知らせることを集める手帳を返す。 */
function listSources(db: Executor, viewerId: number, now: Date): Source[] {
  const mailing = listActiveGrants(db, viewerId, now).filter(
    ({ mail, mailedSince }) => mail !== "none" && mailedSince !== null,
  );
  const names = mailing.length > 0 ? listShareNames(db, viewerId) : new Map<number, string>();
  const handbooks = new Map(
    mailing.map(({ ownerId, ownerLoginName, ownerTimeZone }) => [
      ownerId,
      { name: names.get(ownerId) ?? ownerLoginName, timeZone: ownerTimeZone },
    ]),
  );
  return [
    { ownerId: viewerId, handbook: null },
    ...[...handbooks].map(([ownerId, handbook]) => ({ ownerId, handbook })),
  ];
}

/** メールに載せてよい薬の、名前と単位と、載せてよい範囲。 */
interface Showable extends MailMedication {
  readonly since: Date | null;
  /** 残量も知らせてよいか。 */
  readonly stock: boolean;
}

/**
 * 手帳の薬のうち、メールで知らせてよいものを返す。記録を外へ出すので、必ず権限の判定を通す（ADR-0018）。
 * 名前は、受け取る人が隠しているか、持ち主が許していなければ伏せる（S-31）。
 */
function medicationsToShow(
  db: Executor,
  ownerId: number,
  { user, settings }: Recipient,
  now: Date,
): Map<number, Showable> {
  const accessOf = mailAccessResolver(db, user.id, now);
  return new Map(
    listPrescriptions(db, ownerId).flatMap((row) => {
      const allowed = accessOf(row);
      if (!allowed || !canView(allowed.access, "content") || !canView(allowed.access, "schedule")) return [];
      const { since, named } = allowed;
      const common = { since, stock: canView(allowed.access, "stock"), hidden: settings.hideNames || !named };
      return row.medications.map(({ id, name, unit }) => [id, { name, unit, ...common }] as const);
    }),
  );
}

/** 指定した期間の、知らせてよい回を、載せる薬と一緒に返す。知らせることがなければ、記録を読まない。 */
function listShowableDoses(
  db: Executor,
  ownerId: number,
  recipient: Recipient,
  [after, until]: readonly [Date, Date],
  now: Date,
): { readonly medication: Showable; readonly dose: DayDose }[] {
  const due = listDueDoses(db, ownerId, after, until, now);
  if (due.length === 0) return [];
  const showable = medicationsToShow(db, ownerId, recipient, now);
  return due.flatMap(({ medicationId, dose }) => {
    const medication = showable.get(medicationId);
    return medication && (medication.since === null || dose.at > medication.since) ? [{ medication, dose }] : [];
  });
}

/** 知らせてよい、残量が少ない薬を返す。知らせることがなければ、記録を読まない。 */
function listShowableLowStock(db: Executor, ownerId: number, recipient: Recipient, now: Date) {
  const low = listLowStock(db, ownerId, recipient);
  if (low.length === 0) return [];
  const showable = medicationsToShow(db, ownerId, recipient, now);
  return low.flatMap((one) => {
    const shown = showable.get(one.medication.id);
    return shown?.stock ? [{ ...one, shown }] : [];
  });
}

/** 1 つの手帳で今までに起きた、知らせることを足す。何度呼んでも、同じものは 1 つだけになる。 */
function collect(db: Executor, recipient: Recipient, { ownerId }: Source, now: Date): void {
  const { user, settings } = recipient;
  const pending = { userId: user.id, ownerId: ownerId === user.id ? null : ownerId, nextAttemptAt: now };
  if (settings.doses) {
    const after = new Date(Math.max(settings.enabledAt.getTime(), now.getTime() - LIFETIME_MS.doses));
    const due = listShowableDoses(db, ownerId, recipient, [after, now], now);
    for (const at of new Set(due.map(({ dose }) => dose.at.getTime()))) {
      repository.insertNotification(db, { ...pending, kind: "doses", dueAt: new Date(at) });
    }
  }
  if (settings.lowStock) {
    const low = listShowableLowStock(db, ownerId, recipient, now);
    const noticed = repository.listNoticedSchedules(
      db,
      user.id,
      low.map(({ tracking }) => tracking.schedule.id),
    );
    for (const { medication, tracking } of low) {
      const scheduleId = tracking.schedule.id;
      if (noticed.has(scheduleId)) continue;
      // 飲んで減ったのではなく、初めから少なかった薬は知らせない（ADR-0019）。
      const start = tracking.amount + sumDosesOf(db, scheduleId);
      if (Math.floor(start / automaticDailyAmount(medication.dosage)!) <= settings.lowStockDays) continue;
      repository.insertNotification(db, { ...pending, kind: "low_stock", dueAt: now, scheduleId });
    }
  }
}

/** 送る 1 通と、それで知らせたことになる行。 */
interface Letter {
  readonly rows: readonly NotificationRow[];
  /** 今の内容で文を作る。知らせることがなくなっていれば `null`。 */
  readonly compose: (db: Executor) => MailMessage | null;
}

/**
 * 行の手帳を、送る直前に調べ直す。待つ間に、許可の取り消しや期限切れ、表示名の変更があるためである。
 * @returns もう知らせてはいけなければ `undefined`
 */
const sourceOf = (db: Executor, { ownerId }: NotificationRow, viewerId: number, now: Date): Source | undefined =>
  listSources(db, viewerId, now).find((source) => source.ownerId === (ownerId ?? viewerId));

/** 服薬の時刻の知らせを作る。待つ間に飲んだか、やめた薬は載せない。 */
function doseLetter(row: NotificationRow, recipient: Recipient, now: Date): Letter {
  const { user, settings } = recipient;
  return {
    rows: [row],
    compose: (db) => {
      const source = sourceOf(db, row, user.id, now);
      if (!source || !settings.doses) return null;
      const before = new Date(row.dueAt.getTime() - 1);
      const doses = listShowableDoses(db, source.ownerId, recipient, [before, row.dueAt], now).map(
        ({ medication, dose }) => ({
          ...medication,
          amount: dose.amount,
          waiting: dose.record?.hold === "waiting",
        }),
      );
      return doses.length > 0 ? composeDoses(user, row.dueAt, doses, source.handbook) : null;
    },
  };
}

/** 1 つの手帳の残量の知らせを、待っている分をまとめて作る。待つ間に数え直したか、飲み終わった薬は載せない。 */
function lowStockLetter(rows: readonly NotificationRow[], recipient: Recipient, now: Date): Letter {
  const { user, settings } = recipient;
  return {
    rows,
    compose: (db) => {
      const source = sourceOf(db, rows[0]!, user.id, now);
      if (!source || !settings.lowStock) return null;
      const scheduleIds = new Set(rows.map(({ scheduleId }) => scheduleId));
      const low = listShowableLowStock(db, source.ownerId, recipient, now)
        .filter(({ tracking }) => scheduleIds.has(tracking.schedule.id))
        .map(({ shown, tracking, daysLeft }) => ({ ...shown, amount: tracking.amount, daysLeft }));
      return low.length > 0 ? composeLowStock(user, low, source.handbook) : null;
    },
  };
}

/** 共有の知らせが止まったことを、待っている分をまとめて作る。画面で確かめたものは、行ごと消えている。 */
const stopLetter = (rows: readonly NotificationRow[], { user }: Recipient): Letter => ({
  rows,
  compose: (db) => {
    const ids = new Set(rows.map(({ stopId }) => stopId));
    const names = listMailStops(db, user.id).flatMap(({ id, name }) => (ids.has(id) ? [name] : []));
    return names.length > 0 ? composeShareStopped(user, names) : null;
  },
});

/** 操作の知らせを、待っている分をまとめて作る（S-12）。 */
const accountLetter = (rows: readonly NotificationRow[], { user }: Recipient): Letter => ({
  rows,
  compose: (db) => {
    const auditIds = rows.map(({ auditId }) => auditId!);
    return composeAccount(
      user,
      repository.listAuditByIds(db, auditIds).map((entry) => ({
        ...entry,
        byOther: entry.actorId !== null && entry.actorId !== user.id,
      })),
    );
  },
});

/** 今試す通知を取り出し、次に試す時点を先に書く。処理が重なっても、同じものを 2 度送らないためである。 */
function claim(db: Executor, userId: number, now: Date): NotificationRow[] {
  return repository.listDueNotifications(db, userId, now).filter((row) => {
    if (now.getTime() - row.dueAt.getTime() > LIFETIME_MS[row.kind]) {
      repository.updateNotifications(db, [row.id], { state: "dropped" });
      return false;
    }
    const minutes = RETRY_MINUTES[Math.min(row.attempts, RETRY_MINUTES.length - 1)]!;
    repository.updateNotifications(db, [row.id], {
      attempts: row.attempts + 1,
      nextAttemptAt: new Date(now.getTime() + minutes * MINUTE_MS),
    });
    return true;
  });
}

/** 1 人分の通知を集めて送る。 */
async function notifyUser(database: AppDatabase, recipient: Recipient, now: Date): Promise<void> {
  const { user, settings, smtp } = recipient;
  // 使えないアカウントには、使えなくなったことなどの操作だけを知らせる。
  const isActive = user.disabledAt === null && user.deletedAt === null;
  const rows = database.transaction(
    (tx) => {
      if (isActive) for (const source of listSources(tx, user.id, now)) collect(tx, recipient, source, now);
      return claim(tx, user.id, now);
    },
    { behavior: "immediate" },
  );
  const {
    account = [],
    doses = [],
    low_stock: lowStock = [],
    share_stopped: stopped = [],
  } = Object.groupBy(rows, ({ kind }) => kind);
  const letters = [
    ...(account.length > 0 ? [accountLetter(account, recipient)] : []),
    ...doses.map((row) => doseLetter(row, recipient, now)),
    // 自分の薬と、ほかの人の薬を、1 通に混ぜない。
    ...[...Map.groupBy(lowStock, ({ ownerId }) => ownerId).values()].map((rows) =>
      lowStockLetter(rows, recipient, now),
    ),
    ...(stopped.length > 0 ? [stopLetter(stopped, recipient)] : []),
  ];
  for (const { rows: included, compose } of letters) {
    const ids = included.map(({ id }) => id);
    const message = isActive || included[0]!.kind === "account" ? compose(database) : null;
    if (!message) {
      repository.updateNotifications(database, ids, { state: "dropped" });
      continue;
    }
    // 相手のサーバーに続けて失敗しても仕方がないので、残りも次に回す。
    if ((await sendAndRecord(smtp, settings.address, message, now)) !== null) return;
    repository.updateNotifications(database, ids, { state: "sent" });
  }
}

/**
 * 全員の通知を集めて送る（定期処理）。先に服薬を残量に反映しておく。
 * 1 人の失敗で、ほかの人の通知を止めない。メールサーバーに断られたことは、本人の設定に残し、失敗には数えない。
 * @returns 予期しない理由で処理できなかった利用者の数
 */
export async function notifyEveryone(database: AppDatabase, now: Date): Promise<number> {
  stopEndedMails(database, now);
  const results = await Promise.allSettled(
    repository.listRecipients(database).map((recipient) => notifyUser(database, recipient, now)),
  );
  // 例外の文には記録の値が入ることがあるので、ログに出さず、数だけを返す。
  return results.filter(({ status }) => status === "rejected").length;
}
