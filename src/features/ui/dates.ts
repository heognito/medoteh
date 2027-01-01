import { useFormatter } from "next-intl";

/**
 * `YYYY-MM-DD` の日付を表示用に直す関数を返す。
 * 日付は時差を持たないので、必ず UTC として扱う。端末の時間帯で読むと、1 日ずれることがある。
 */
export function useDayFormat() {
  const format = useFormatter();
  const show = (day: string, options: Pick<Intl.DateTimeFormatOptions, "year" | "month" | "day" | "weekday">) =>
    format.dateTime(new Date(`${day}T00:00:00Z`), { ...options, timeZone: "UTC" });
  return {
    /** 例: 2026年4月1日(水) */
    full: (day: string) => show(day, { year: "numeric", month: "long", day: "numeric", weekday: "short" }),
    /** 例: 2026年4月 */
    month: (day: string) => show(day, { year: "numeric", month: "long" }),
    /** 例: 水 */
    weekday: (day: string) => show(day, { weekday: "short" }),
  };
}
