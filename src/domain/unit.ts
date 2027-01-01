/** 単位に付けるアイコン（ADR-0009）。薬のアイコンにもなる。絵は `src/features/units/unit-icon.tsx` で描く。 */
export const UNIT_ICONS = [
  "tablet",
  "capsule",
  "sachet",
  "powder",
  "grain",
  "ball",
  "patch",
  "tube",
  "jar",
  "bottle",
  "piece",
  "drop",
  "spray",
  "syringe",
  "spoon",
  "cup",
] as const;

/** {@link UNIT_ICONS} の型。 */
export type UnitIcon = (typeof UNIT_ICONS)[number];

/** アイコンを選んでいない単位に使うもの。DB の列の初期値と同じにする。 */
export const DEFAULT_UNIT_ICON: UnitIcon = "tablet";

/** 単位の一覧での分類。`common` はよく使うもの、`other` はほかの単位、`own` は利用者が足したもの。 */
export const UNIT_GROUPS = ["common", "other", "own"] as const;

/**
 * 全員に共通の単位を表すコード。一覧に並べる順に書く（R-04）。行そのものはマイグレーションで入れる。
 * 名前は言語で変わるので DB には持たず、`messages/` の `Units.names` に置く（ADR-0002）。
 */
export const UNIT_CODES = [
  "tablet",
  "capsule",
  "packet",
  "dose",
  "grain",
  "pill",
  "sheet",
  "tube",
  "gram",
  "milliliter",
  "piece",
  "drop",
  "use",
] as const;

/** {@link UNIT_CODES} の型。 */
export type UnitCode = (typeof UNIT_CODES)[number];

/** 共通の単位のうち、「ほかの単位」に分類するもの。残りは「よく使う単位」とする。 */
const OTHER_CODES: readonly UnitCode[] = ["piece", "drop", "use"];

/** 一覧での場所を決めるのに使う、単位の値。 */
interface ListedUnit {
  readonly id: number;
  /** 共通の単位のコード。利用者が足した単位では null。 */
  readonly code: UnitCode | null;
}

/** 単位の分類を返す。 */
export function unitGroupOf({ code }: ListedUnit): (typeof UNIT_GROUPS)[number] {
  if (code === null) return "own";
  return OTHER_CODES.includes(code) ? "other" : "common";
}

/** 単位を一覧の順に並べる比較。共通のものを決まった順に、続けて利用者のものを足した順に置く。 */
export function compareUnits(a: ListedUnit, b: ListedUnit): number {
  const rank = ({ code }: ListedUnit) => (code === null ? UNIT_CODES.length : UNIT_CODES.indexOf(code));
  return rank(a) - rank(b) || a.id - b.id;
}
