import type { z } from "zod";
import type { Unit, UnitInput, unitReferenceSchema } from "../../contract/unit.ts";
import { compareUnits, DEFAULT_UNIT_ICON, unitGroupOf } from "../../domain/unit.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { sharedUnitCodeOf } from "../shared-unit-names.ts";
import { AppError } from "../errors.ts";
import * as repository from "../repositories/units.ts";

/** 保存した行を応答の形に直す。 */
const present = (row: repository.UnitRow): Unit => ({
  id: row.id,
  code: row.code,
  name: row.name,
  icon: row.icon,
  group: unitGroupOf(row),
});

/** 選べる単位を、一覧の順に返す。ほかの人が足したものは含めない。 */
export function listUnits(viewerId: number): Unit[] {
  return repository.listUnits(getDatabase(), viewerId).sort(compareUnits).map(present);
}

/**
 * 同じ名前の単位が、ほかにないことを確かめる。共通の単位とも重ねない。
 * @param exceptId 名前を変えている単位の ID
 * @throws {AppError} `unit_name_taken`
 */
function assertNameFree(db: Executor, userId: number, name: string, exceptId?: number): void {
  const existing = repository.findOwnUnitByName(db, userId, name);
  if (sharedUnitCodeOf(name) || (existing && existing.id !== exceptId)) throw new AppError("unit_name_taken");
}

/**
 * 自分の単位を取り出す。
 * @throws {AppError} `not_found`。共通の単位も、ほかの人の単位も、変えられないものとして同じに扱う
 */
function assertOwned(db: Executor, userId: number, id: number): void {
  if (!repository.findOwnUnit(db, userId, id)) throw new AppError("not_found");
}

/**
 * 自分の単位を足す（R-04）。
 * @throws {AppError} `unit_name_taken`
 */
export function createUnit(userId: number, input: UnitInput): Unit {
  return getDatabase().transaction(
    (tx) => {
      assertNameFree(tx, userId, input.name);
      return present(repository.insertUnit(tx, userId, input));
    },
    { behavior: "immediate" },
  );
}

/**
 * 自分の単位の名前とアイコンを変える。登録済みの薬の表示も変わる。
 * @throws {AppError} `not_found`、`unit_name_taken`
 */
export function updateUnit(userId: number, id: number, input: UnitInput): void {
  getDatabase().transaction(
    (tx) => {
      assertOwned(tx, userId, id);
      assertNameFree(tx, userId, input.name, id);
      repository.updateUnit(tx, id, input);
    },
    { behavior: "immediate" },
  );
}

/**
 * 自分の単位を消す。
 * @throws {AppError} `not_found`。使っている薬があれば `unit_in_use`
 */
export function deleteUnit(userId: number, id: number): void {
  getDatabase().transaction(
    (tx) => {
      assertOwned(tx, userId, id);
      // 量だけが残ると意味が分からなくなるので、薬が使っている単位は消させない。
      if (repository.isUnitUsed(tx, id)) throw new AppError("unit_in_use");
      repository.deleteUnit(tx, id);
    },
    { behavior: "immediate" },
  );
}

/**
 * 薬に付ける単位の ID を返す。一覧にない名前なら、利用者の単位として足す。
 * 共通の単位の名前で書かれていたら、共通の単位を使う。
 * 読み取った処方の単位や、入力の途中で消された単位でも、記録を保存できるようにするためである。
 */
export function ensureUnit(db: Executor, userId: number, unit: z.infer<typeof unitReferenceSchema>): number {
  // コードがなければ名前がある。どちらか 1 つだけがあることは、入力の検証で確かめている。
  const name = unit.name ?? "";
  const code = unit.code ?? sharedUnitCodeOf(name);
  if (code) return repository.findSharedUnit(db, code).id;
  const existing = repository.findOwnUnitByName(db, userId, name);
  return (existing ?? repository.insertUnit(db, userId, { name, icon: DEFAULT_UNIT_ICON })).id;
}
