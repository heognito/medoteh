import { amountSchema, dosageInputSchema, dosageSchema, type Dosage } from "../../contract/dosage.ts";
import { formatAmount, parseAmount } from "../../domain/amount.ts";
import { dosageKindOf } from "../../domain/dosage.ts";
import { isMealSlot } from "../../domain/timing.ts";
import { AiError } from "./error.ts";
import { answerSchema, type AiMedication, type Answer } from "./prompt.ts";

/**
 * 時点ごとの量を決める。
 * AI の量は、合計が QR の 1 日量と合うときだけ使う。操られても、処方より多い量を勧めないためである（S-27）。
 * @returns 10 進の文字列の並び。決められなければ、利用者に入れてもらうために `null` の並び
 */
function amountsOf({ doses }: Answer, dose: string | null): (string | null)[] {
  const blank = doses.map(() => null);
  if (dose === null) return blank;
  const total = parseAmount(dose);
  const given = doses.map(({ amount }) => amount);
  if (given.every((amount) => amount === null)) {
    // 書かれていない量は、AI に計算させず、規則による候補と同じ方法で分ける。
    const isEven = total > 0 && total % doses.length === 0;
    return isEven ? doses.map(() => formatAmount(total / doses.length)) : blank;
  }
  const parsed = given.map((amount) => (amountSchema.safeParse(amount).success ? parseAmount(amount!) : 0));
  const isConsistent = !parsed.includes(0) && parsed.reduce((sum, amount) => sum + amount, 0) === total;
  return isConsistent ? parsed.map(formatAmount) : blank;
}

/** 決まった時に飲む用法に直す。関係のない項目に入った値は使わない。 */
function toScheduled(answer: Answer, { dose }: AiMedication): unknown {
  const amounts = amountsOf(answer, dose);
  const dayRule = answer.day_rule ?? (answer.weekdays.length > 0 ? "weekdays" : "daily");
  return {
    kind: "scheduled",
    // 食事のある時間帯がなければ、食事との関係は意味を持たない。
    mealRelation: answer.doses.some(({ slot }) => isMealSlot(slot)) ? answer.meal_relation : null,
    doses: answer.doses.map(({ slot }, index) => ({ slot, timing: null, amount: amounts[index] })),
    dayRule,
    weekdays: dayRule === "weekdays" ? answer.weekdays : [],
  };
}

/**
 * 頓服の用法に直す。関係のない項目に入った値は使わない。
 * @throws {AiError} 場面がないか、場面の文が用法にないとき。画面に出る文なので、AI が書いたものは使わない（S-27）
 */
function toAsNeeded(answer: Answer, usage: string, { dose }: AiMedication): unknown {
  const other = answer.other_situation?.trim() || null;
  if (other !== null ? !usage.includes(other) : answer.situations.length === 0) throw new AiError("wrong_answer");
  return {
    kind: "as_needed",
    situations: answer.situations,
    otherSituation: other,
    // 屯服の用量は 1 回量なので、AI に聞かずにそのまま使う。
    amount: dose,
    dailyLimit: answer.daily_limit,
    intervalHours: answer.interval_hours,
  };
}

/**
 * AI の答えを調べ、用法の候補に直す。
 * 守るのは、安全と、壊れた答えで想定外の動きをしないことだけとする。読み方の正しさはプロンプトで高め、
 * 最後は利用者が元の文と見比べて決める（ADR-0011）。
 * @param text AI が返した文字
 * @param usage AI に渡した用法の文
 * @param medication 薬の情報
 * @returns 候補。AI が「分からない」と答えたら `null`
 * @throws {AiError} 形が違えば `bad_response`、用法として使えなければ `wrong_answer`
 */
export function readAnswer(text: string, usage: string, medication: AiMedication): Dosage | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new AiError("bad_response");
  }
  const parsed = answerSchema.safeParse(value);
  if (!parsed.success) throw new AiError("bad_response");
  const answer = parsed.data;
  if (answer.decision === "unknown") return null;
  // 剤形によって用量の意味が違う。種類の合わない用法を使うと、量を取り違える。
  if (answer.decision !== dosageKindOf(medication.form)) throw new AiError("wrong_answer");
  const dosage =
    answer.decision === "scheduled" ? toScheduled(answer, medication) : toAsNeeded(answer, usage, medication);
  // 時点の重なりや曜日のない曜日指定は、画面から保存するときと同じ検証で断る。
  const checked = dosageInputSchema.safeParse(dosage);
  if (!checked.success) throw new AiError("wrong_answer");
  // 自分の時刻は使わないので、画面に見せる形にそのまま直せる。
  return dosageSchema.parse(checked.data);
}
