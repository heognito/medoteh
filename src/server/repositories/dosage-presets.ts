import { and, asc, eq } from "drizzle-orm";
import type { DosagePresetInput } from "../../contract/dosage.ts";
import type { Executor } from "../db/client.ts";
import { dosagePresets } from "../db/schema.ts";

/** `dosage_presets` の 1 行。 */
export type DosagePresetRow = typeof dosagePresets.$inferSelect;

/** 利用者が保存した用法を、保存した順に返す。 */
export function listDosagePresets(db: Executor, userId: number): DosagePresetRow[] {
  return db.select().from(dosagePresets).where(eq(dosagePresets.userId, userId)).orderBy(asc(dosagePresets.id)).all();
}

/** 利用者が保存した用法を、名前で探す。 */
export function findDosagePresetByName(db: Executor, userId: number, name: string): DosagePresetRow | undefined {
  return db
    .select()
    .from(dosagePresets)
    .where(and(eq(dosagePresets.userId, userId), eq(dosagePresets.name, name)))
    .get();
}

/** 利用者が保存した用法を探す。ほかの人のものは返さない。 */
export function findDosagePreset(db: Executor, userId: number, id: number): DosagePresetRow | undefined {
  return db
    .select()
    .from(dosagePresets)
    .where(and(eq(dosagePresets.userId, userId), eq(dosagePresets.id, id)))
    .get();
}

/** 用法を保存する。 */
export function insertDosagePreset(db: Executor, userId: number, values: DosagePresetInput): DosagePresetRow {
  return db
    .insert(dosagePresets)
    .values({ ...values, userId })
    .returning()
    .get();
}

/** 保存した用法の名前、アイコン、内容を変える。 */
export function updateDosagePreset(db: Executor, id: number, { name, icon, dosage }: DosagePresetInput): void {
  db.update(dosagePresets).set({ name, icon, dosage }).where(eq(dosagePresets.id, id)).run();
}

/** 保存した用法を消す。 */
export function deleteDosagePreset(db: Executor, id: number): void {
  db.delete(dosagePresets).where(eq(dosagePresets.id, id)).run();
}
