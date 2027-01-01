import type { Dosage } from "../../contract/dosage.ts";
import type { OwnTiming, Timings } from "../../contract/timing.ts";
import { isMealSlot, SLOTS, timeOfSlot, toDayTime, type MealRelation, type Slot } from "../../domain/timing.ts";

type Scheduled = Extract<Dosage, { kind: "scheduled" }>;
type AsNeeded = Extract<Dosage, { kind: "as_needed" }>;

/** 飲む時刻を画面の中で指す値。用意した時間帯か、自分の時刻の ID を文字列にしたもの。 */
export type TimeKey = Slot | `${number}`;

/** 自分の時刻を指す値を作る。 */
export const keyOf = (timing: Pick<OwnTiming, "id">): TimeKey => `${timing.id}`;

/** 組み立てている途中の用法。種類を切り替えても、もう一方に入れた値を残す。数の欄は、書きかけの値も持てるように文字列にする。 */
export interface DosageDraft {
  readonly kind: Dosage["kind"];
  readonly times: readonly TimeKey[];
  /** 時刻ごとの 1 回の量。まだ入れていない時刻では、`amount` を使う。 */
  readonly amounts: Partial<Record<TimeKey, string>>;
  readonly mealRelation: MealRelation | null;
  readonly dayRule: Scheduled["dayRule"];
  readonly weekdays: Scheduled["weekdays"];
  readonly situations: AsNeeded["situations"];
  readonly otherSituation: string;
  readonly dailyLimit: string;
  readonly intervalHours: string;
  /** 頓服の 1 回の量。時刻を足したときの、量の初期値にもする。 */
  readonly amount: string;
}

/**
 * 用法を、組み立てる途中の形に直す。
 * @param dosage 今の用法。なければ、食後に飲む用法から始める
 * @param kind 用法がないときに、先に見せる種類
 * @param amount 用法がないときの、1 回の量
 */
export function toDosageDraft(dosage: Dosage | null, kind: Dosage["kind"], amount: string): DosageDraft {
  const empty: DosageDraft = {
    kind,
    times: [],
    amounts: {},
    mealRelation: "after_meal",
    dayRule: "daily",
    weekdays: [],
    situations: [],
    otherSituation: "",
    dailyLimit: "",
    intervalHours: "",
    amount,
  };
  if (dosage === null) return empty;
  if (dosage.kind === "as_needed") {
    return {
      ...empty,
      kind: dosage.kind,
      situations: dosage.situations,
      otherSituation: dosage.otherSituation ?? "",
      dailyLimit: dosage.dailyLimit?.toString() ?? "",
      intervalHours: dosage.intervalHours?.toString() ?? "",
      amount: dosage.amount ?? "",
    };
  }
  const doses = dosage.doses.map((dose) => ({ ...dose, key: dose.slot ?? keyOf(dose.timing!) }));
  return {
    ...empty,
    kind: dosage.kind,
    times: doses.map(({ key }) => key),
    amounts: Object.fromEntries(doses.map(({ key, amount: dose }) => [key, dose ?? ""])),
    mealRelation: doses.some(({ slot }) => slot && isMealSlot(slot)) ? dosage.mealRelation : empty.mealRelation,
    dayRule: dosage.dayRule,
    weekdays: dosage.weekdays,
  };
}

/** 選んだ時刻の 1 つ。 */
export interface ChosenTime {
  readonly key: TimeKey;
  readonly slot: Slot | null;
  readonly timing: OwnTiming | null;
  /** 飲む時刻（`HH:MM`）。 */
  readonly time: string;
  readonly amount: string;
}

/** 選んだ時刻を、選んだ順ではなく、一日の順と自分の時刻の順に並べて返す。 */
export function chosenTimes(draft: DosageDraft, { settings, own }: Timings): ChosenTime[] {
  const amountOf = (key: TimeKey) => draft.amounts[key] ?? draft.amount;
  return [
    ...SLOTS.map((slot) => ({ slot, timing: null, key: slot, time: timeOfSlot(settings, slot, draft.mealRelation) })),
    ...own.map((timing) => ({ slot: null, timing, key: keyOf(timing), time: toDayTime(timing.time, settings.dayEnd) })),
  ]
    .filter(({ key }) => draft.times.includes(key))
    .map((item) => ({ ...item, amount: amountOf(item.key) }));
}

const integerOrNull = (value: string) => (value ? Number(value) : null);

/**
 * 組み立てた内容を用法に直す。
 * @returns 時刻を 1 つも選んでいなければ `null`。文だけの用法か、用法なしとする
 */
export function toDosage(draft: DosageDraft, timings: Timings): Dosage | null {
  if (draft.kind === "as_needed") {
    return {
      kind: "as_needed",
      situations: [...draft.situations],
      otherSituation: draft.otherSituation.trim() || null,
      amount: draft.amount || null,
      dailyLimit: integerOrNull(draft.dailyLimit),
      intervalHours: integerOrNull(draft.intervalHours),
    };
  }
  const chosen = chosenTimes(draft, timings);
  if (chosen.length === 0) return null;
  return {
    kind: "scheduled",
    // 食事のない時間帯だけなら、選んだままの関係を残さない。
    mealRelation: chosen.some(({ slot }) => slot && isMealSlot(slot)) ? draft.mealRelation : null,
    doses: chosen.map(({ slot, timing, amount }) => ({ slot, timing, amount: amount || null })),
    dayRule: draft.dayRule,
    weekdays: draft.dayRule === "weekdays" ? [...draft.weekdays] : [],
  };
}
