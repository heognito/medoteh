/** 飲む時間帯（ADR-0009）。一覧に並べる順に書く。名前は `messages/` に置く（ADR-0002）。 */
export const SLOTS = ["wake", "morning", "noon", "evening", "bedtime"] as const;

/** {@link SLOTS} の型。 */
export type Slot = (typeof SLOTS)[number];

/** 食事のある時間帯。食事との関係は、これらにだけ付く。 */
export const MEAL_SLOTS = ["morning", "noon", "evening"] as const satisfies readonly Slot[];

/** {@link MEAL_SLOTS} の型。 */
export type MealSlot = (typeof MEAL_SLOTS)[number];

/** 食事との関係。早い順に書く。 */
export const MEAL_RELATIONS = [
  "before_meal",
  "just_before_meal",
  "just_after_meal",
  "after_meal",
  "between_meals",
] as const;

/** {@link MEAL_RELATIONS} の型。 */
export type MealRelation = (typeof MEAL_RELATIONS)[number];

/** 生活の時刻からの間隔を決めるもの。 */
export const OFFSETS = [...MEAL_RELATIONS, "before_bedtime"] as const;

/**
 * 自分の時刻と、保存した用法に付けるアイコン。利用者が選べるものだけを並べる。
 * 絵は `src/features/timings/timing-icon.tsx` で描く。
 */
export const TIMING_ICONS = ["wake", "morning", "noon", "evening", "bedtime", "as_needed", "mug", "bag"] as const;

/** {@link TIMING_ICONS} の型。 */
export type TimingIcon = (typeof TIMING_ICONS)[number];

/** 間隔の上限（分）。 */
export const MAX_OFFSET_MINUTES = 240;

/** 「1 日の終わり」として選べる時刻。 */
export const DAY_ENDS = ["24:00", "24:30", "25:00", "25:30", "26:00", "26:30", "26:59"] as const;

/** {@link DAY_ENDS} の型。 */
export type DayEnd = (typeof DAY_ENDS)[number];

/** 個別に決めた時刻。「朝食後だけ 8:15」のような例外を表し、計算した時刻より優先する。 */
export interface TimingOverride {
  readonly slot: MealSlot;
  readonly relation: MealRelation;
  /** 時計の時刻（`HH:MM`）。 */
  readonly time: string;
}

/**
 * 服用の時刻を決める設定（R-11）。時刻は `HH:MM` で、利用者のタイムゾーンのものとする。
 * `dayEnd` のほかは時計の時刻で持つ。どちらの日の分かは、使うときに {@link toDayTime} で決める。
 */
export interface TimingSettings {
  /** 生活の時刻。朝、昼、夕は食事を始める時刻、`bedtime` は就寝の時刻。 */
  readonly times: Readonly<Record<Slot, string>>;
  /** 生活の時刻からの間隔（分）。前か後かは、項目ごとに決まっている。 */
  readonly offsets: Readonly<Record<(typeof OFFSETS)[number], number>>;
  readonly overrides: readonly TimingOverride[];
  /** 0 時を過ぎた服用を、いつまで前の日の分とするか。 */
  readonly dayEnd: DayEnd;
}

/** 設定を変えていない人の値。 */
export const DEFAULT_TIMING_SETTINGS: TimingSettings = {
  times: { wake: "06:30", morning: "07:30", noon: "12:00", evening: "18:30", bedtime: "22:30" },
  offsets: {
    before_meal: 30,
    just_before_meal: 5,
    just_after_meal: 0,
    after_meal: 30,
    between_meals: 120,
    before_bedtime: 30,
  },
  overrides: [],
  dayEnd: "25:00",
};

const DAY_MINUTES = 24 * 60;

/** `HH:MM` を、その日の 0 時からの分に直す。 */
export const toMinutes = (time: string): number => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

/** その日の 0 時からの分を、`HH:MM` に直す。 */
const fromMinutes = (minutes: number): string =>
  [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, "0")).join(":");

/** 0 時を過ぎた、前の日の分の時刻か。例: 25:00 */
export const isAfterMidnight = (time: string): boolean => toMinutes(time) >= DAY_MINUTES;

/** 前の日の分として書いた時刻を、時計の時刻に直す。例: 25:00 → 01:00 */
export const toClockTime = (time: string): string => fromMinutes(toMinutes(time) % DAY_MINUTES);

/**
 * 時計の時刻が「1 日の終わり」までなら、前の日の分としての書き方に直す。例: 01:00 → 25:00
 * @param time 時計の時刻。書きかけの空の値は、そのまま返す
 * @param dayEnd 1 日の終わり。この時刻も前の日に含める
 */
export function toDayTime(time: string, dayEnd: DayEnd): string {
  const late = toMinutes(time) + DAY_MINUTES;
  return time && late <= toMinutes(dayEnd) ? fromMinutes(late) : time;
}

/** 食事のある時間帯か。 */
export const isMealSlot = (slot: Slot): slot is MealSlot => (MEAL_SLOTS as readonly Slot[]).includes(slot);

/** 生活の時刻より前に飲むものの間隔か。そうでなければ、後に飲む。 */
export const isEarlier = (offset: (typeof OFFSETS)[number]): boolean =>
  ["before_meal", "just_before_meal", "before_bedtime"].includes(offset);

/** その日の朝の時間帯か。早起きの人のために、2:30 のような時刻も前の日の分にしない。 */
export const isEarlySlot = (slot: Slot): boolean => slot === "wake" || slot === "morning";

/**
 * 時間帯に飲む時刻を求める。
 * @param settings 利用者の設定
 * @param slot 時間帯
 * @param relation 食事との関係。食事のない時間帯では使わない。`null` なら食事の時刻とする
 * @returns `HH:MM` の時刻。0 時を過ぎた前の日の分は 25:00 のように書く
 */
export function timeOfSlot(settings: TimingSettings, slot: Slot, relation: MealRelation | null): string {
  const override = settings.overrides.find((item) => item.slot === slot && item.relation === relation);
  // 「就寝前」は、就寝の時刻そのものではなく、その前に飲む。
  const offset = slot === "bedtime" ? "before_bedtime" : isMealSlot(slot) && !override ? relation : null;
  const minutes = offset === null ? 0 : settings.offsets[offset];
  const moved = toMinutes(override?.time ?? settings.times[slot]) + (offset && isEarlier(offset) ? -minutes : minutes);
  if (isEarlySlot(slot)) return fromMinutes(Math.max(moved, 0));
  return toDayTime(fromMinutes((moved + DAY_MINUTES) % DAY_MINUTES), settings.dayEnd);
}
