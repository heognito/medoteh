import { isTimeZone } from "../../domain/time-zone.ts";

/** 端末から決めたタイムゾーン。 */
export interface DetectedTimeZone {
  readonly name: string;
  /** `location` は位置情報、`clock` は端末の時計の設定から決めたことを表す。 */
  readonly source: "location" | "clock";
}

/** 数分前の位置でも同じ地域とみなせるので、測り直さない。正確さは要らないので、早く答えの出る方法を使わせる。 */
const POSITION_OPTIONS: PositionOptions = { enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: 10_000 };

/** 位置情報の使用が、すでに許可されているか。 */
async function isGranted(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: "geolocation" })).state === "granted";
  } catch {
    // 許可の状態を調べられないブラウザーでは、突然たずねることになるので、許可されていないとみなす。
    return false;
  }
}

/**
 * 端末の位置からタイムゾーンを決める（ADR-0015）。
 * 座標からの変換も端末の中だけで行う。座標は、どこにも送らず、残さない（S-21）。
 * @param mayAsk 許可を求めてよいか。利用者がボタンを押したときだけ `true` にする
 * @returns 位置が分からなければ、端末の時計の設定
 */
export async function detectTimeZone(mayAsk: boolean): Promise<DetectedTimeZone> {
  const clock = { name: new Intl.DateTimeFormat().resolvedOptions().timeZone, source: "clock" } as const;
  // 安全でない接続では、ブラウザーが位置情報を使わせない。
  if (!window.isSecureContext || !navigator.geolocation) return clock;
  if (!mayAsk && !(await isGranted())) return clock;
  try {
    const { coords } = await new Promise<GeolocationPosition>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, POSITION_OPTIONS),
    );
    // 変換の表は大きいので、使うときだけ読み込む。
    const { default: lookUp } = await import("@photostructure/tz-lookup");
    const name = lookUp(coords.latitude, coords.longitude);
    // 新しくできた地域の名前を、古いブラウザーが知らないことがある。
    return isTimeZone(name) ? { name, source: "location" } : clock;
  } catch {
    // 許可されなかったか、測れなかった。
    return clock;
  }
}

/** 同じタイムゾーンか。`Asia/Kolkata` と `Asia/Calcutta` のような別名は、同じものとして扱う。 */
export function isSameTimeZone(a: string, b: string): boolean {
  const canonical = (name: string) =>
    isTimeZone(name) ? new Intl.DateTimeFormat("en", { timeZone: name }).resolvedOptions().timeZone : name;
  return canonical(a) === canonical(b);
}
