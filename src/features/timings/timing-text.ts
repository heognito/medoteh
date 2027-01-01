import { useFormatter, useTranslations } from "next-intl";
import {
  isAfterMidnight,
  isEarlier,
  isMealSlot,
  type MealRelation,
  type OFFSETS,
  type Slot,
} from "../../domain/timing.ts";

/** `HH:MM` の時刻を、画面の言語の書き方に直す関数を返す。例: 7:30、25:00 */
export function useTimeFormat() {
  const format = useFormatter();
  // 日付を持たない時刻なので、UTC として読み、UTC として書く。
  return (time: string) =>
    // 24 時以降は `Date` で表せない。前の日の続きだと分かるように、そのまま見せる。
    isAfterMidnight(time)
      ? time
      : format.dateTime(new Date(`1970-01-01T${time}:00Z`), { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

/** 間隔を文にする関数を返す。例: 30 分前、2 時間後、すぐ */
export function useOffsetText() {
  const t = useTranslations("Timings");
  const format = useFormatter();
  const unit = (value: number, name: "hour" | "minute") =>
    value > 0 ? [format.number(value, { style: "unit", unit: name, unitDisplay: "long" })] : [];
  return (offset: (typeof OFFSETS)[number], minutes: number) => {
    if (minutes === 0) return t("atOnce");
    const duration = [...unit(Math.floor(minutes / 60), "hour"), ...unit(minutes % 60, "minute")].join(" ");
    return t(isEarlier(offset) ? "earlier" : "later", { duration });
  };
}

/** 時間帯と食事との関係の名前を返す関数を作る。例: 朝食後、就寝前。食事との関係を決めなければ、時間帯だけにする */
export function useSlotName() {
  const t = useTranslations("Timings");
  return (slot: Slot, relation: MealRelation | null) =>
    relation !== null && isMealSlot(slot) ? t(`meals.${slot}.${relation}`) : t(`slots.${slot}`);
}
