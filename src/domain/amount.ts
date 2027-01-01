/** 量を整数で持つための倍率。JAHIS の用量は小数 5 桁までなので、10 万倍する。 */
export const AMOUNT_SCALE = 100_000;

/** 剤形（JAHIS 別表 4）。 */
export const DOSAGE_FORMS = [
  "internal",
  "internal_drops",
  "as_needed",
  "injection",
  "external",
  "decoction",
  "hot_water",
  "material",
  "other",
] as const;

/** {@link DOSAGE_FORMS} のどれか。 */
export type DosageForm = (typeof DOSAGE_FORMS)[number];

/** 用量に日数（屯服は回数）を掛けると総量になる剤形。ほかの剤形は、用量がそのまま全量を表す。 */
const MULTIPLIED_FORMS: ReadonlySet<DosageForm> = new Set(["internal", "as_needed", "decoction", "hot_water"]);

/**
 * 10 進の文字列を、10 万倍した整数に直す。
 * 浮動小数点では残量に誤差がたまるので、文字列のまま桁をそろえる。
 * @param text 例: `"1.5"`。小数は 5 桁まで。
 * @returns 例: `150000`
 * @throws {RangeError} 形式が違うか、正確に表せない大きさのとき
 */
export function parseAmount(text: string): number {
  const match = /^(\d+)(?:\.(\d{1,5}))?$/.exec(text);
  const scaled = match ? Number(`${match[1]}${(match[2] ?? "").padEnd(5, "0")}`) : Number.NaN;
  if (!Number.isSafeInteger(scaled)) throw new RangeError("量の形式が正しくない");
  return scaled;
}

/**
 * 10 万倍した整数を、10 進の文字列に直す。末尾の 0 は付けない。
 * @param scaled 0 以上の整数
 */
export function formatAmount(scaled: number): string {
  const digits = String(scaled).padStart(6, "0");
  const fraction = digits.slice(-5).replace(/0+$/, "");
  return fraction ? `${digits.slice(0, -5)}.${fraction}` : digits.slice(0, -5);
}

/**
 * 剤形ごとの「用量」の意味に従って、総量を計算する（docs/architecture/dose-engine.md）。
 * @param form 剤形
 * @param dose 用量（10 万倍した整数）。分からなければ `null`
 * @param days 日数。屯服では回数。分からなければ `null`
 * @returns 総量（10 万倍した整数）。材料が足りなければ `null`
 */
export function calculateTotal(form: DosageForm, dose: number | null, days: number | null): number | null {
  if (dose === null) return null;
  if (!MULTIPLIED_FORMS.has(form)) return dose;
  return days === null ? null : dose * days;
}
