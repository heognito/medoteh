import { and, asc, eq, sql } from "drizzle-orm";
import type { OwnTimingInput } from "../../contract/timing.ts";
import { DEFAULT_TIMING_SETTINGS, type TimingSettings } from "../../domain/timing.ts";
import type { Executor } from "../db/client.ts";
import { dosagePresets, medications, ownTimings, timingSettings } from "../db/schema.ts";

/** 服用の時刻の設定を返す。まだ変えていなければ、初期値を返す。 */
export function findTimingSettings(db: Executor, userId: number): TimingSettings {
  const row = db.select().from(timingSettings).where(eq(timingSettings.userId, userId)).get();
  return row?.settings ?? DEFAULT_TIMING_SETTINGS;
}

/** 服用の時刻の設定を保存する。 */
export function saveTimingSettings(db: Executor, userId: number, settings: TimingSettings): void {
  db.insert(timingSettings)
    .values({ userId, settings })
    .onConflictDoUpdate({ target: timingSettings.userId, set: { settings } })
    .run();
}

/** `own_timings` の 1 行。 */
export type OwnTimingRow = typeof ownTimings.$inferSelect;

/** 利用者が足した時刻を、時計の時刻の順に返す。 */
export function listOwnTimings(db: Executor, userId: number): OwnTimingRow[] {
  return db
    .select()
    .from(ownTimings)
    .where(eq(ownTimings.userId, userId))
    .orderBy(asc(ownTimings.time), asc(ownTimings.id))
    .all();
}

/** 利用者が足した時刻を、名前で探す。 */
export function findOwnTimingByName(db: Executor, userId: number, name: string): OwnTimingRow | undefined {
  return db
    .select()
    .from(ownTimings)
    .where(and(eq(ownTimings.userId, userId), eq(ownTimings.name, name)))
    .get();
}

/** 利用者が足した時刻を探す。ほかの人のものは返さない。 */
export function findOwnTiming(db: Executor, userId: number, id: number): OwnTimingRow | undefined {
  return db
    .select()
    .from(ownTimings)
    .where(and(eq(ownTimings.userId, userId), eq(ownTimings.id, id)))
    .get();
}

/** 時刻を足す。 */
export function insertOwnTiming(db: Executor, userId: number, values: OwnTimingInput): OwnTimingRow {
  return db
    .insert(ownTimings)
    .values({ ...values, userId })
    .returning()
    .get();
}

/** 足した時刻の名前、アイコン、時刻を変える。 */
export function updateOwnTiming(db: Executor, id: number, { name, icon, time }: OwnTimingInput): void {
  db.update(ownTimings).set({ name, icon, time }).where(eq(ownTimings.id, id)).run();
}

/** 足した時刻を消す。 */
export function deleteOwnTiming(db: Executor, id: number): void {
  db.delete(ownTimings).where(eq(ownTimings.id, id)).run();
}

/** 足した時刻を使っている薬か、保存した用法があるか。ごみ箱の記録の薬も数える。 */
export function isOwnTimingUsed(db: Executor, id: number): boolean {
  return [medications, dosagePresets].some((table) => {
    const used = sql`exists (
      select 1 from json_each(${table.dosage}, '$.doses') as dose
      where json_extract(dose.value, '$.timing.id') = ${id}
    )`;
    return db.select({ id: table.id }).from(table).where(used).limit(1).get() !== undefined;
  });
}
