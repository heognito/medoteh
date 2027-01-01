import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  max,
  ne,
  notExists,
  or,
  sql,
  sum,
  type SQLWrapper,
} from "drizzle-orm";
import type { DosageInput } from "../../contract/dosage.ts";
import { SAME_DOSE_MS } from "../../domain/schedule.ts";
import type { Executor } from "../db/client.ts";
import {
  doseEvents,
  doseSchedules,
  medications,
  medicationStatusChanges,
  notifications,
  prescriptions,
  stockEntries,
  users,
} from "../db/schema.ts";
import { findStopped, type Stopped } from "./status.ts";

/** `dose_events` の 1 行。 */
type DoseEventRow = typeof doseEvents.$inferSelect;

/** 利用者が「飲んだ」を押して減らす残量。 */
export interface ManualStock {
  /** 残量（10 万倍した整数）。 */
  readonly amount: number;
  /** 自動の残量に合わせた時点。これより前の服薬は、もう残量に入っている。 */
  readonly since: Date;
}

/** 服薬 1 回と、それが台帳に書いた内容。 */
export interface DoseRecord extends DoseEventRow {
  /** 自動の台帳の増減。まだ減らしていなければ `null`。 */
  readonly change: number | null;
  /** 頓服の記録を取り消したか。 */
  readonly cancelled: boolean;
  /** 「飲んだ」を押した時点と、手動の台帳の増減。押していないか、取り消した後なら `null`。 */
  readonly taken: { readonly at: Date; readonly change: number } | null;
  /** 「飲まなかった」と答えた時点と、自動の残量に戻した量。答えていないか、取り消した後なら `null`（ADR-0013）。 */
  readonly skipped: { readonly at: Date; readonly change: number } | null;
}

/** 残量を数えている薬の、今の状態。 */
export interface Tracking {
  readonly schedule: typeof doseSchedules.$inferSelect;
  /** 自動の残量（10 万倍した整数）。 */
  readonly amount: number;
  /** 手動の残量。一度も数えていなければ `null`。手動の管理が OFF の間は、前の値のまま残る。 */
  readonly manual: ManualStock | null;
  /** 最近の服薬。時刻を変えた日に、同じ回をもう一度数えないために使う。押して取り消しただけの回は含めない。 */
  readonly recent: readonly DoseRecord[];
  /** 予定より早く「飲んだ」を押し、まだ自動の残量から減らしていない服薬（ADR-0013）。 */
  readonly pending: readonly DoseRecord[];
  /** 前の回と近すぎて、飲むかの答えを待っている回（ADR-0015）。早い順に並ぶ。 */
  readonly waiting: readonly DoseRecord[];
  /** 服用をやめた記録。やめていなければ `null`。やめている間は、予定を止める（ADR-0014）。 */
  readonly stopped: Stopped | null;
}

/** 予定を持つ薬と、その持ち主。 */
export interface TrackedMedication {
  readonly id: number;
  readonly userId: number;
  readonly dosage: DosageInput | null;
  readonly fixedTimeZone: string | null;
}

/** 予定の計算に使う、薬の列。 */
const scheduledColumns = {
  id: medications.id,
  dosage: medications.dosage,
  fixedTimeZone: medications.fixedTimeZone,
};

/** 服薬に、台帳に書いた内容を付ける。 */
function withEntries(db: Executor, events: readonly DoseEventRow[]): DoseRecord[] {
  const rows = db
    .select()
    .from(stockEntries)
    .where(
      inArray(
        stockEntries.doseEventId,
        events.map(({ id }) => id),
      ),
    )
    .orderBy(asc(stockEntries.id))
    .all();
  const byEvent = Map.groupBy(rows, ({ doseEventId }) => doseEventId);
  return events.map((event) => {
    const { auto = [], manual = [] } = Object.groupBy(byEvent.get(event.id) ?? [], ({ ledger }) => ledger);
    // 押すのと取り消すのは繰り返せるので、最後の行が今の状態を表す。
    const last = manual.at(-1);
    const lastAuto = auto.at(-1);
    return {
      ...event,
      change: auto.find(({ reason }) => reason === "dose")?.amount ?? null,
      cancelled: auto.some(({ reason }) => reason === "cancel"),
      taken: last?.reason === "dose" ? { at: last.createdAt, change: last.amount } : null,
      skipped: lastAuto?.reason === "skip" ? { at: lastAuto.createdAt, change: lastAuto.amount } : null,
    };
  });
}

/** 自動の残量からまだ減らしていない服薬だけを選ぶ条件。 */
const notDeducted = (db: Executor) =>
  notExists(
    db
      .select({ id: stockEntries.id })
      .from(stockEntries)
      .where(
        and(
          eq(stockEntries.doseEventId, doseEvents.id),
          eq(stockEntries.ledger, "auto"),
          eq(stockEntries.reason, "dose"),
        ),
      ),
  );

/** 薬ごとの、数えている状態を返す。数えていない薬は、結果に含めない。 */
export function findTracking(db: Executor, medicationIds: readonly number[]): Map<number, Tracking> {
  const active = and(inArray(doseSchedules.medicationId, [...medicationIds]), isNull(doseSchedules.endedAt));
  const schedules = db.select().from(doseSchedules).where(active).all();
  const tracked = schedules.map(({ medicationId }) => medicationId);
  const amounts = new Map(
    db
      .select({ id: stockEntries.medicationId, amount: sum(stockEntries.amount).mapWith(Number) })
      .from(stockEntries)
      .where(and(eq(stockEntries.ledger, "auto"), inArray(stockEntries.medicationId, tracked)))
      .groupBy(stockEntries.medicationId)
      .all()
      .map(({ id, amount }) => [id, amount]),
  );
  const manual = new Map(
    db
      .select({
        id: stockEntries.medicationId,
        amount: sum(stockEntries.amount).mapWith(Number),
        since: sql<Date>`max(case when ${stockEntries.reason} = 'start' then ${stockEntries.createdAt} end)`.mapWith(
          stockEntries.createdAt,
        ),
      })
      .from(stockEntries)
      .where(and(eq(stockEntries.ledger, "manual"), inArray(stockEntries.medicationId, tracked)))
      .groupBy(stockEntries.medicationId)
      .all()
      .map(({ id, ...stock }) => [id, stock]),
  );
  const events = db
    .select({ event: doseEvents })
    .from(doseEvents)
    .innerJoin(doseSchedules, eq(doseSchedules.id, doseEvents.scheduleId))
    .where(
      and(
        active,
        or(gt(doseEvents.scheduledAt, sql`${doseSchedules.settledUntil} - ${SAME_DOSE_MS}`), notDeducted(db)),
      ),
    )
    .all();
  const records = Map.groupBy(
    withEntries(
      db,
      events.map(({ event }) => event),
    )
      .filter(({ change, taken, hold }) => change !== null || taken || hold)
      .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime()),
    ({ scheduleId }) => scheduleId,
  );
  const stopped = findStopped(db, tracked);
  return new Map(
    schedules.map((schedule) => [
      schedule.medicationId,
      {
        schedule,
        amount: amounts.get(schedule.medicationId) ?? 0,
        manual: manual.get(schedule.medicationId) ?? null,
        recent: records.get(schedule.id) ?? [],
        pending: records.get(schedule.id)?.filter(({ change, taken }) => change === null && taken) ?? [],
        waiting: records.get(schedule.id)?.filter(({ hold }) => hold === "waiting") ?? [],
        stopped: stopped.get(schedule.medicationId) ?? null,
      },
    ]),
  );
}

/**
 * 残量を数えている薬を返す。ごみ箱の記録と、削除したアカウントの薬は含めない（R-45）。
 * @param userId 指定すると、その利用者の薬だけを返す
 */
export function listTrackedMedications(db: Executor, userId?: number): TrackedMedication[] {
  return db
    .select({ ...scheduledColumns, userId: prescriptions.userId })
    .from(doseSchedules)
    .innerJoin(medications, eq(medications.id, doseSchedules.medicationId))
    .innerJoin(prescriptions, eq(prescriptions.id, medications.prescriptionId))
    .innerJoin(users, eq(users.id, prescriptions.userId))
    .where(
      and(
        isNull(doseSchedules.endedAt),
        isNull(prescriptions.deletedAt),
        isNull(users.deletedAt),
        userId === undefined ? undefined : eq(users.id, userId),
      ),
    )
    .all();
}

/** 利用者の、残量を数えている薬をすべて返す。ごみ箱の記録の薬も含める。 */
export function listAllTracked(db: Executor, userId: number): Omit<TrackedMedication, "userId">[] {
  return db
    .select(scheduledColumns)
    .from(doseSchedules)
    .innerJoin(medications, eq(medications.id, doseSchedules.medicationId))
    .innerJoin(prescriptions, eq(prescriptions.id, medications.prescriptionId))
    .where(and(isNull(doseSchedules.endedAt), eq(prescriptions.userId, userId)))
    .all();
}

/** 頓服の服薬に付ける、回の鍵。 */
export const AS_NEEDED_KEY = "as_needed";

/** 取り消していない服薬だけを選ぶ条件。 */
const notCancelled = (db: Executor) =>
  notExists(
    db
      .select({ id: stockEntries.id })
      .from(stockEntries)
      .where(and(eq(stockEntries.doseEventId, doseEvents.id), eq(stockEntries.reason, "cancel"))),
  );

/** 指定した日の分として記録した服薬を、薬の ID と一緒に、記録した順に返す。数え直す前のものも、取り消したものも含める。 */
export function listDosesOfDay(
  db: Executor,
  medicationIds: readonly number[],
  day: string,
): (DoseRecord & { medicationId: number; scheduleEndedAt: Date | null })[] {
  const rows = db
    .select({
      event: doseEvents,
      medicationId: doseSchedules.medicationId,
      scheduleEndedAt: doseSchedules.endedAt,
    })
    .from(doseEvents)
    .innerJoin(doseSchedules, eq(doseSchedules.id, doseEvents.scheduleId))
    .where(and(inArray(doseSchedules.medicationId, [...medicationIds]), eq(doseEvents.day, day)))
    .orderBy(asc(doseEvents.id))
    .all();
  return withEntries(
    db,
    rows.map(({ event }) => event),
  ).map((record, index) => {
    const { medicationId, scheduleEndedAt } = rows[index]!;
    return { ...record, medicationId, scheduleEndedAt };
  });
}

/** 頓服を最後に飲んだ時点を、薬ごとに返す。取り消したものは除く。 */
export function findLastTaken(db: Executor, medicationIds: readonly number[]): Map<number, Date> {
  const rows = db
    .select({ id: doseSchedules.medicationId, at: max(doseEvents.scheduledAt) })
    .from(doseEvents)
    .innerJoin(doseSchedules, eq(doseSchedules.id, doseEvents.scheduleId))
    .where(
      and(
        inArray(doseSchedules.medicationId, [...medicationIds]),
        eq(doseEvents.doseKey, AS_NEEDED_KEY),
        notCancelled(db),
      ),
    )
    .groupBy(doseSchedules.medicationId)
    .all();
  return new Map(rows.map(({ id, at }) => [id, at!]));
}

/** 「飲んだ」も「飲まなかった」も選んでいない服薬。 */
export interface UntakenDose {
  readonly id: number;
  readonly scheduledAt: Date;
  /** 予定の量（10 万倍した整数）。 */
  readonly amount: number;
  /** 自動の残量から、実際に減らした量。 */
  readonly deducted: number;
}

/**
 * 自動の残量から減らしたのに、飲んだかどうかを答えていない服薬を、早い順に返す（R-14）。
 * @param after この時点は含めない
 * @param until この時点は含める
 */
export function listUntaken(db: Executor, scheduleId: number, after: Date, until: Date, limit: number): UntakenDose[] {
  const entriesOf = (ledger: "auto" | "manual") =>
    sql`from ${stockEntries} where ${stockEntries.doseEventId} = ${doseEvents.id} and ${stockEntries.ledger} = ${ledger}`;
  const lastReason = (ledger: "auto" | "manual") =>
    sql`(select ${stockEntries.reason} ${entriesOf(ledger)} order by ${stockEntries.id} desc limit 1)`;
  return db
    .select({
      id: doseEvents.id,
      scheduledAt: doseEvents.scheduledAt,
      amount: doseEvents.amount,
      deducted: sql<number>`(select 0 - sum(${stockEntries.amount}) ${entriesOf("auto")})`,
    })
    .from(doseEvents)
    .where(
      and(
        eq(doseEvents.scheduleId, scheduleId),
        gt(doseEvents.scheduledAt, after),
        lte(doseEvents.scheduledAt, until),
        ne(doseEvents.doseKey, AS_NEEDED_KEY),
        // 押すのと取り消すのは繰り返せるので、最後の行で見分ける。まだ自動の残量から減らしていない回では、行がない。
        sql`${lastReason("auto")} <> 'skip'`,
        sql`coalesce(${lastReason("manual")}, '') <> 'dose'`,
      ),
    )
    .orderBy(asc(doseEvents.scheduledAt), asc(doseEvents.id))
    .limit(limit)
    .all();
}

/** 服薬 1 回と、その薬、予定が終わった時点を返す。 */
export function findDose(
  db: Executor,
  id: number,
): (DoseRecord & { medicationId: number; scheduleEndedAt: Date | null }) | undefined {
  const row = db
    .select({ event: doseEvents, medicationId: doseSchedules.medicationId, scheduleEndedAt: doseSchedules.endedAt })
    .from(doseEvents)
    .innerJoin(doseSchedules, eq(doseSchedules.id, doseEvents.scheduleId))
    .where(eq(doseEvents.id, id))
    .get();
  if (!row) return undefined;
  const { event, ...medication } = row;
  return { ...withEntries(db, [event])[0]!, ...medication };
}

/** 予定を足し、ID を返す。 */
export function insertSchedule(db: Executor, values: typeof doseSchedules.$inferInsert): number {
  return db.insert(doseSchedules).values(values).returning({ id: doseSchedules.id }).get().id;
}

/** 予定の、指定した列だけを変える。 */
export function updateSchedule(
  db: Executor,
  id: number,
  values: Partial<Pick<Tracking["schedule"], "anchorDay" | "settledUntil" | "endedAt">>,
): void {
  db.update(doseSchedules).set(values).where(eq(doseSchedules.id, id)).run();
}

/**
 * 服薬を記録し、ID を返す。
 * 押して取り消しただけの回があれば、今の内容に直して、その ID を返す。
 * @returns 同じ回をすでに自動の残量から減らしていれば、何もせず `undefined`
 */
export function saveDoseEvent(db: Executor, values: typeof doseEvents.$inferInsert): number | undefined {
  const { day, timeZone, amount, hold = null, previousAt = null } = values;
  return db
    .insert(doseEvents)
    .values(values)
    .onConflictDoUpdate({
      target: [doseEvents.scheduleId, doseEvents.scheduledAt, doseEvents.doseKey],
      set: { day, timeZone, amount, hold, previousAt },
      setWhere: notDeducted(db),
    })
    .returning({ id: doseEvents.id })
    .get()?.id;
}

/** 前の回と近すぎた回の状態を変える。`null` にすると、止めるのをやめ、ほかの回と同じように扱う。 */
export function updateHold(db: Executor, ids: readonly number[], hold: DoseEventRow["hold"]): void {
  db.update(doseEvents)
    .set({ hold })
    .where(inArray(doseEvents.id, [...ids]))
    .run();
}

/** 予定のある薬を、最後に飲んだ時点を返す。残量を数え直す前の分も含める。飲んでいないと答えた回は除く。 */
export function findLastDoseAt(db: Executor, medicationId: number): Date | undefined {
  const rows = db
    .select({ event: doseEvents })
    .from(doseEvents)
    .innerJoin(doseSchedules, eq(doseSchedules.id, doseEvents.scheduleId))
    .where(and(eq(doseSchedules.medicationId, medicationId), ne(doseEvents.doseKey, AS_NEEDED_KEY)))
    .orderBy(desc(doseEvents.scheduledAt))
    // 早く押した回や、飲まなかった回が並んでいても、その前の回まで届く数にする。
    .limit(30)
    .all();
  const times = withEntries(
    db,
    rows.map(({ event }) => event),
  )
    .filter(({ change, taken, skipped }) => (change !== null || taken) && !skipped)
    // 予定より早く押した回は、押した時点に飲んでいる。遅く押した回は、押し忘れかもしれないので、予定の時刻とする。
    .map(({ scheduledAt, taken }) => Math.min(scheduledAt.getTime(), taken?.at.getTime() ?? Infinity));
  return times.length > 0 ? new Date(Math.max(...times)) : undefined;
}

/** 残量を数え始めてから、服薬で減らした量を返す。取り消した分と、「飲まなかった」と答えた分は含めない。 */
export function sumDosesOf(db: Executor, scheduleId: number): number {
  const row = db
    .select({ amount: sum(stockEntries.amount).mapWith(Number) })
    .from(stockEntries)
    .innerJoin(doseEvents, eq(doseEvents.id, stockEntries.doseEventId))
    .where(and(eq(stockEntries.ledger, "auto"), eq(doseEvents.scheduleId, scheduleId)))
    .get();
  return -(row?.amount ?? 0);
}

/** 服薬を、別の予定に移す。残量を数え直しても、早く飲んだ回をもう一度数えないために使う。 */
export function moveDoseEvents(db: Executor, ids: readonly number[], scheduleId: number): void {
  db.update(doseEvents)
    .set({ scheduleId })
    .where(inArray(doseEvents.id, [...ids]))
    .run();
}

/** 残量の増減を台帳に足す。 */
export function insertStockEntry(db: Executor, values: typeof stockEntries.$inferInsert): void {
  db.insert(stockEntries).values(values).run();
}

/**
 * 記録の薬の、予定、服薬、残量、中止の履歴をすべて消す。記録かアカウントを完全に消すときだけ使う。
 * @param prescriptionIds 記録の ID の一覧か、それを返す問い合わせ
 */
export function deleteStockOf(db: Executor, prescriptionIds: number[] | SQLWrapper): void {
  const owned = db
    .select({ id: medications.id })
    .from(medications)
    .where(inArray(medications.prescriptionId, prescriptionIds));
  const schedules = db
    .select({ id: doseSchedules.id })
    .from(doseSchedules)
    .where(inArray(doseSchedules.medicationId, owned));
  db.delete(stockEntries).where(inArray(stockEntries.medicationId, owned)).run();
  db.delete(doseEvents).where(inArray(doseEvents.scheduleId, schedules)).run();
  db.delete(notifications).where(inArray(notifications.scheduleId, schedules)).run();
  db.delete(doseSchedules).where(inArray(doseSchedules.medicationId, owned)).run();
  db.delete(medicationStatusChanges).where(inArray(medicationStatusChanges.medicationId, owned)).run();
}
