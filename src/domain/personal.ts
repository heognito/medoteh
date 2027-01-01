/**
 * 印刷するときに黒塗りにできる、個人に関わる項目（ADR-0012）。画面に並べる順に書く。
 * - `body`: 血液型と体重
 * - `history`: アレルギー歴、副作用歴、既往歴
 * - `note`: 何が書かれているか決まっていない文と、規格にない項目
 */
export const PERSONAL_KINDS = [
  "name",
  "birthday",
  "sex",
  "address",
  "phone",
  "emergency",
  "body",
  "history",
  "condition",
  "hospital",
  "doctor",
  "pharmacy",
  "pharmacist",
  "note",
] as const;

/** {@link PERSONAL_KINDS} の 1 つ。 */
export type PersonalKind = (typeof PERSONAL_KINDS)[number];
