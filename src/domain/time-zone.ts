/** 選んでいない人のタイムゾーン（ADR-0015）。 */
export const DEFAULT_TIME_ZONE = "Asia/Tokyo";

/**
 * `Asia/Tokyo` のような、地域の名前で表したタイムゾーンかを調べる。
 * `+09:00` のような時差だけの値は、夏時間の切り替わりを表せないので断る。
 */
export function isTimeZone(name: string): boolean {
  if (!/^[A-Za-z]/.test(name)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
