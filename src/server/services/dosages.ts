import type { Dosage, DosageInput, DosagePreset, DosagePresetInput } from "../../contract/dosage.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import * as repository from "../repositories/dosage-presets.ts";
import { listOwnTimings, type OwnTimingRow } from "../repositories/timings.ts";

/**
 * 用法が使う自分の時刻が、持ち主のものであることを確かめる。
 * 確かめないと、ほかの人の時刻の ID を送るだけで、その名前を読めてしまう。
 * @throws {AppError} 持ち主のものでない時刻があれば `invalid_request`
 */
export function assertUsableDosage(db: Executor, ownerId: number, dosage: DosageInput | null): void {
  if (dosage?.kind !== "scheduled") return;
  const owned = new Set(listOwnTimings(db, ownerId).map(({ id }) => id));
  if (dosage.doses.some(({ timing }) => timing && !owned.has(timing.id))) throw new AppError("invalid_request");
}

/**
 * 保存した用法を応答の形に直す。
 * @param timings 持ち主が足した時刻。使っている時刻は消せないので、必ず見つかる
 */
export function presentDosage(dosage: DosageInput, timings: readonly OwnTimingRow[]): Dosage {
  if (dosage.kind === "as_needed") return dosage;
  return {
    ...dosage,
    doses: dosage.doses.map(({ slot, timing, amount }) => {
      const own = timing && timings.find(({ id }) => id === timing.id)!;
      return { slot, timing: own && { id: own.id, name: own.name, icon: own.icon }, amount };
    }),
  };
}

/** 自分が保存した用法を返す（R-11c）。 */
export function listDosagePresets(viewerId: number): DosagePreset[] {
  const db = getDatabase();
  const timings = listOwnTimings(db, viewerId);
  return repository.listDosagePresets(db, viewerId).map((row) => present(row, timings));
}

/** 保存した行を応答の形に直す。 */
const present = (
  { id, name, icon, dosage }: repository.DosagePresetRow,
  timings: readonly OwnTimingRow[],
): DosagePreset => ({ id, name, icon, dosage: presentDosage(dosage, timings) });

/**
 * 保存できる内容で、同じ名前の用法がほかにないことを確かめる。
 * @param exceptId 変えている用法の ID
 * @throws {AppError} `dosage_name_taken`、`invalid_request`
 */
function assertSavable(db: Executor, userId: number, { name, dosage }: DosagePresetInput, exceptId?: number): void {
  assertUsableDosage(db, userId, dosage);
  const existing = repository.findDosagePresetByName(db, userId, name);
  if (existing && existing.id !== exceptId) throw new AppError("dosage_name_taken");
}

/**
 * 自分が保存した用法であることを確かめる。
 * @throws {AppError} `not_found`。ほかの人の用法も、存在しないものと区別しない
 */
function assertOwned(db: Executor, userId: number, id: number): void {
  if (!repository.findDosagePreset(db, userId, id)) throw new AppError("not_found");
}

/**
 * 用法に名前とアイコンを付けて保存する（R-11c）。
 * @throws {AppError} `dosage_name_taken`、`invalid_request`
 */
export function createDosagePreset(userId: number, input: DosagePresetInput): DosagePreset {
  return getDatabase().transaction(
    (tx) => {
      assertSavable(tx, userId, input);
      return present(repository.insertDosagePreset(tx, userId, input), listOwnTimings(tx, userId));
    },
    { behavior: "immediate" },
  );
}

/**
 * 保存した用法を変える。登録済みの薬は変わらない。
 * @throws {AppError} `not_found`、`dosage_name_taken`、`invalid_request`
 */
export function updateDosagePreset(userId: number, id: number, input: DosagePresetInput): void {
  getDatabase().transaction(
    (tx) => {
      assertOwned(tx, userId, id);
      assertSavable(tx, userId, input, id);
      repository.updateDosagePreset(tx, id, input);
    },
    { behavior: "immediate" },
  );
}

/**
 * 保存した用法を消す。登録済みの薬は変わらない。
 * @throws {AppError} `not_found`
 */
export function deleteDosagePreset(userId: number, id: number): void {
  getDatabase().transaction(
    (tx) => {
      assertOwned(tx, userId, id);
      repository.deleteDosagePreset(tx, id);
    },
    { behavior: "immediate" },
  );
}
