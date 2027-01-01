import { parseAmount } from "./amount.ts";
import { WEEKDAYS, type DAY_RULES } from "./dosage.ts";
import { timeOfSlot, toDayTime, toMinutes, type MealRelation, type Slot, type TimingSettings } from "./timing.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** 次の回を探す日数。週に 1 回の薬でも、必ず 1 回は入る長さにする。 */
export const LOOKAHEAD_DAYS = 9;

/** 同じ回とみなす、時刻のずれの上限。1 日の長さより短く、1 日の中での時刻の変更より長くする。 */
export const SAME_DOSE_MS = 20 * 60 * MINUTE_MS;

/** 予定の時刻から、「飲んだ」の押し忘れとみなすまでに待つ時間（分）の選択肢（R-14）。 */
export const OVERDUE_MINUTES = [30, 60, 120, 180, 360, 720] as const;

/** 決まった時に飲む用法のうち、予定を作るのに使う部分。 */
interface ScheduledDosage {
  readonly kind: "scheduled";
  readonly mealRelation: MealRelation | null;
  readonly doses: readonly {
    readonly slot: Slot | null;
    readonly timing: { readonly id: number } | null;
    readonly amount: string | null;
  }[];
  readonly dayRule: (typeof DAY_RULES)[number];
  readonly weekdays: readonly (typeof WEEKDAYS)[number][];
}

/** 薬の用法。頓服と、用法のない薬には、予定がない。 */
type AnyDosage = ScheduledDosage | { readonly kind: "as_needed" } | null;

/** 飲む時刻を決めるための、利用者の設定。 */
export interface DoseClock {
  readonly timeZone: string;
  readonly settings: TimingSettings;
  /** 利用者が足した時刻。`time` は時計の時刻（`HH:MM`）。 */
  readonly own: readonly { readonly id: number; readonly time: string }[];
}

/** 予定された 1 回分。 */
export interface PlannedDose {
  /** どの日の分か（`YYYY-MM-DD`）。 */
  readonly day: string;
  /** 用法の中のどの回か。用法の量を変えても変わらない。例: `slot:morning`、`timing:3` */
  readonly key: string;
  readonly at: Date;
  /** 1 回の量。決めていなければ `null`。 */
  readonly amount: string | null;
}

/** 書式の作成は遅いので、タイムゾーンごとに使い回す。 */
const formatters = new Map<string, Intl.DateTimeFormat>();

/** その時点の、現地の時計の表示を、UTC の時点とみなした値で返す。 */
function wallClock(at: number, timeZone: string): number {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year!, parts.month! - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/**
 * 現地の時計の表示を、時点に直す。
 * 夏時間の終わりで 2 度ある時刻は、先のほうとする。始まりで飛ばされた時刻は、飛ばされた分だけ後にする。
 * @param wall 時計の表示を、UTC の時点とみなした値
 */
function toInstant(wall: number, timeZone: string): number {
  const offsetAt = (at: number) => wallClock(at, timeZone) - at;
  // 切り替わりは続けて起きないので、前後 1 日の時差のどちらかが必ず当てはまる。
  const before = wall - offsetAt(wall - DAY_MS);
  const after = wall - offsetAt(wall + DAY_MS);
  return [before, after].find((at) => wallClock(at, timeZone) === wall) ?? before;
}

/** 日付を、1970-01-01 からの日数に直す。 */
const toDayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/** その時点の、現地の日付（`YYYY-MM-DD`）を返す。 */
export const localDay = (at: Date, timeZone: string): string =>
  new Date(wallClock(at.getTime(), timeZone)).toISOString().slice(0, 10);

/** その時点の、現地の時計の時刻（`HH:MM`）を返す。 */
export const localTime = (at: Date, timeZone: string): string =>
  new Date(wallClock(at.getTime(), timeZone)).toISOString().slice(11, 16);

/** 2 つのタイムゾーンの時計が、その時点で同じ時刻を指すか。東京とソウルのように、名前が違っても時差がないことがある。 */
export const isSameClock = (a: string, b: string, at: Date): boolean =>
  wallClock(at.getTime(), a) === wallClock(at.getTime(), b);

/**
 * その時点が、服用の上でどの日に入るかを返す（R-11）。「1 日の終わり」までは、前の日の続きとする。
 * @returns `YYYY-MM-DD`
 */
export function doseDay(at: Date, { timeZone, settings }: DoseClock): string {
  // 終わりの時刻ちょうどの 1 分間も、前の日に含める。
  const late = (toMinutes(settings.dayEnd) - 24 * 60 + 1) * MINUTE_MS;
  return new Date(wallClock(at.getTime(), timeZone) - late).toISOString().slice(0, 10);
}

/** 飲む日かを調べる。`anchorDay` が `null` なら、「1 日おき」はどの日からでも始められるものとする。 */
function isDoseDay({ dayRule, weekdays }: ScheduledDosage, dayNumber: number, anchorDay: string | null): boolean {
  // 1970-01-01 は木曜日で、一覧は月曜日から並ぶ。
  if (dayRule === "weekdays") return weekdays.includes(WEEKDAYS[(((dayNumber + 3) % 7) + 7) % 7]!);
  return dayRule === "daily" || anchorDay === null || (dayNumber - toDayNumber(anchorDay)) % 2 === 0;
}

/**
 * ある期間に飲む回を、早い順に返す。
 * @param dosage 用法。予定のない用法なら、空の一覧を返す
 * @param anchorDay 「1 日おき」を数え始める日。`null` なら、どの日も飲む日とする
 * @param after この時点は含めない
 * @param until この時点は含める
 */
export function dosesBetween(
  dosage: AnyDosage,
  { timeZone, settings, own }: DoseClock,
  anchorDay: string | null,
  after: Date,
  until: Date,
): PlannedDose[] {
  if (dosage?.kind !== "scheduled") return [];
  const times = dosage.doses.flatMap(({ slot, timing, amount }) => {
    const ownTime = own.find(({ id }) => id === timing?.id)?.time;
    const time = slot
      ? timeOfSlot(settings, slot, dosage.mealRelation)
      : ownTime && toDayTime(ownTime, settings.dayEnd);
    if (!time) return [];
    const [hours = 0, minutes = 0] = time.split(":").map(Number);
    return [{ key: slot ? `slot:${slot}` : `timing:${timing?.id}`, minutes: hours * 60 + minutes, amount }];
  });
  const doses: PlannedDose[] = [];
  // 0 時を過ぎた回は前の日の分なので、1 日前から調べる。
  const first = toDayNumber(localDay(after, timeZone)) - 1;
  const last = toDayNumber(localDay(until, timeZone));
  for (let dayNumber = first; dayNumber <= last; dayNumber += 1) {
    if (!isDoseDay(dosage, dayNumber, anchorDay)) continue;
    const day = new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);
    for (const { key, minutes, amount } of times) {
      const at = new Date(toInstant(dayNumber * DAY_MS + minutes * MINUTE_MS, timeZone));
      if (at > after && at <= until) doses.push({ day, key, at, amount });
    }
  }
  return doses.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** {@link dosesBetween} と同じ条件で、指定した時点より後の、しばらくの間の回を返す。 */
export const upcomingDoses = (
  dosage: AnyDosage,
  clock: DoseClock,
  anchorDay: string | null,
  after: Date,
): PlannedDose[] => dosesBetween(dosage, clock, anchorDay, after, new Date(after.getTime() + LOOKAHEAD_DAYS * DAY_MS));

/**
 * 1 日量を返す。時刻と 1 回の量がすべて決まっていて、自動で減らせる用法だけにある（R-12、R-18）。
 * @returns 10 万倍した整数。自動で減らせなければ `null`
 */
export function automaticDailyAmount(dosage: AnyDosage): number | null {
  if (dosage?.kind !== "scheduled") return null;
  const daily = dosage.doses.reduce<number | null>(
    (sum, { amount }) => (sum === null || amount === null ? null : sum + parseAmount(amount)),
    0,
  );
  // 量がすべて 0 なら、いつまでも減らない。
  return daily || null;
}
