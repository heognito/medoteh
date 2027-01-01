import { randomBytes, timingSafeEqual } from "node:crypto";

/** 定期処理の API を呼ぶときに、トークンを入れるヘッダー。 */
export const TICK_HEADER = "x-medoteh-tick";

/**
 * 定期処理を呼べることを示すトークンの置き場所。
 * `server.ts` と、Next.js がビルドした API は別のモジュールになるので、globalThis で渡す。
 */
const holder = globalThis as typeof globalThis & { medotehTickToken?: string };

/** 起動のたびに新しいトークンを作り、覚えておく。ログにもファイルにも出さない（S-22）。 */
export function issueTickToken(): string {
  holder.medotehTickToken = randomBytes(32).toString("hex");
  return holder.medotehTickToken;
}

/** 受け取ったトークンが正しいかを調べる。発行していなければ、必ず `false` を返す。 */
export function matchesTickToken(input: string | null): boolean {
  const expected = Buffer.from(holder.medotehTickToken ?? "");
  const actual = Buffer.from(input ?? "");
  return expected.length > 0 && expected.length === actual.length && timingSafeEqual(expected, actual);
}
