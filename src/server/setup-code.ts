import { randomBytes, timingSafeEqual } from "node:crypto";

/**
 * 最初の管理者を作るためのコードの置き場所。
 * `server.ts` と、Next.js がビルドした API は別のモジュールになるので、globalThis で渡す。
 */
const holder = globalThis as typeof globalThis & { medotehSetupCode?: string };

/**
 * 1 回限りのコードを作り、覚えておく。
 * @returns ログに出すコード
 */
export function issueSetupCode(): string {
  holder.medotehSetupCode = randomBytes(8).toString("hex");
  return holder.medotehSetupCode;
}

/** 入力されたコードが正しいかを調べる。発行していなければ、必ず `false` を返す。 */
export function matchesSetupCode(input: string): boolean {
  const expected = Buffer.from(holder.medotehSetupCode ?? "");
  const actual = Buffer.from(input);
  return expected.length > 0 && expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** 使い終わったコードを無効にする。 */
export function discardSetupCode(): void {
  delete holder.medotehSetupCode;
}
