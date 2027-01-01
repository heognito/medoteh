import { parseAmount, type DosageForm } from "./amount.ts";

/** 飲む日の決め方（ADR-0009）。`weekdays` では、曜日を選ぶ。 */
export const DAY_RULES = ["daily", "every_other_day", "weekdays"] as const;

/** 曜日。月曜日から並べる。 */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** 頓服を飲む場面として、用意したもの。ほかの場面は、利用者が文で書く。 */
export const SITUATIONS = ["pain", "fever", "insomnia", "cough", "nausea", "itch"] as const;

/** 用法のうち、量の計算に使う部分。量は 10 進の文字列で、決めていなければ `null`。 */
type DosageAmounts =
  | { readonly kind: "scheduled"; readonly doses: readonly { readonly amount: string | null }[] }
  | { readonly kind: "as_needed"; readonly amount: string | null };

/**
 * 剤形に合う用法の種類を返す。
 * 屯服の用量は 1 回量、内服などの用量は 1 日量なので、違う種類の用法とは組み合わせられない。
 * @returns 外用などの、どちらの用法も使える剤形では `null`
 */
export function dosageKindOf(form: DosageForm): DosageAmounts["kind"] | null {
  if (form === "as_needed") return "as_needed";
  return form === "internal" || form === "decoction" || form === "hot_water" ? "scheduled" : null;
}

/** 頓服の薬か（R-18a）。用法を文だけで書いた薬は、剤形で決める。 */
export const isAsNeeded = (form: DosageForm, dosage: Pick<DosageAmounts, "kind"> | null): boolean =>
  dosage === null ? form === "as_needed" : dosage.kind === "as_needed";

/**
 * 薬の用量を決める。1 日量と 1 回量は用法から計算し、入力された値より優先する（R-11a）。
 * @param form 剤形
 * @param dosage 組み立てた用法。なければ `null`
 * @param entered 入力された用量（10 万倍した整数）。用法がない薬と、用量が全量を表す剤形で使う
 * @returns 用量（10 万倍した整数）。決めていない量が 1 つでもあれば `null`
 */
export function resolveDose(form: DosageForm, dosage: DosageAmounts | null, entered: number | null): number | null {
  if (dosage === null || dosageKindOf(form) === null) return entered;
  const amounts = dosage.kind === "scheduled" ? dosage.doses.map(({ amount }) => amount) : [dosage.amount];
  // 一部だけを足した量を、1 日量として見せない。
  return amounts.reduce<number | null>(
    (sum, amount) => (sum === null || amount === null ? null : sum + parseAmount(amount)),
    0,
  );
}
