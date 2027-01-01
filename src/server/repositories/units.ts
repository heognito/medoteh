import { and, eq, isNull, or } from "drizzle-orm";
import type { UnitInput } from "../../contract/unit.ts";
import type { UnitCode } from "../../domain/unit.ts";
import type { Executor } from "../db/client.ts";
import { medications, units } from "../db/schema.ts";

/** `units` の 1 行。 */
export type UnitRow = typeof units.$inferSelect;

/** 利用者が使える単位。共通のものと、本人が足したものだけを含む。 */
const usableBy = (userId: number) => or(isNull(units.userId), eq(units.userId, userId));

/** 利用者が使える単位を返す。順序は決めない。 */
export function listUnits(db: Executor, userId: number): UnitRow[] {
  return db.select().from(units).where(usableBy(userId)).all();
}

/** 共通の単位を返す。すべてのコードの行が、マイグレーションで入っている。 */
export function findSharedUnit(db: Executor, code: UnitCode): UnitRow {
  return db.select().from(units).where(eq(units.code, code)).get()!;
}

/** 利用者が足した単位を、名前で探す。 */
export function findOwnUnitByName(db: Executor, userId: number, name: string): UnitRow | undefined {
  return db
    .select()
    .from(units)
    .where(and(eq(units.name, name), eq(units.userId, userId)))
    .get();
}

/** 利用者が足した単位を探す。共通の単位と、ほかの人の単位は返さない。 */
export function findOwnUnit(db: Executor, userId: number, id: number): UnitRow | undefined {
  return db
    .select()
    .from(units)
    .where(and(eq(units.id, id), eq(units.userId, userId)))
    .get();
}

/** 利用者の単位を足す。 */
export function insertUnit(db: Executor, userId: number, values: UnitInput): UnitRow {
  return db
    .insert(units)
    .values({ ...values, userId })
    .returning()
    .get();
}

/** 単位の名前とアイコンを変える。 */
export function updateUnit(db: Executor, id: number, { name, icon }: UnitInput): void {
  db.update(units).set({ name, icon }).where(eq(units.id, id)).run();
}

/** 単位を消す。 */
export function deleteUnit(db: Executor, id: number): void {
  db.delete(units).where(eq(units.id, id)).run();
}

/** 単位を使っている薬があるか。ごみ箱の記録の薬も数える。 */
export function isUnitUsed(db: Executor, id: number): boolean {
  return (
    db.select({ id: medications.id }).from(medications).where(eq(medications.unitId, id)).limit(1).get() !== undefined
  );
}
