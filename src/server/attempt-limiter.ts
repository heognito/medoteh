import { AppError } from "./errors.ts";

/** 制限に達してから、次に試せるまでの時間。 */
const LOCK_MS = 60_000;

/** 覚えておく対象の上限。大量の接続元から送られても、メモリーを使い切らないようにする。 */
const MAX_ENTRIES = 10_000;

/** 対象ごとの失敗の数と、それを忘れる時点。再起動で消えてもよいので、メモリーだけに持つ。 */
const attempts = new Map<string, { failures: number; expiresAt: number }>();

/**
 * パスワードなどの確認を、回数を制限しながら行う。
 * アカウントごとの停止とは別に、短い間の連続した失敗を遅くする（S-07）。
 * @param key 制限する単位（接続元など）
 * @param maxFailures 続けて失敗してよい回数
 * @param verify 確認の処理。正しければ `true` を返す
 * @returns `verify` の結果
 * @throws {AppError} 失敗が続いていれば `too_many_attempts`
 */
export async function limitAttempts(
  key: string,
  maxFailures: number,
  verify: () => Promise<boolean>,
): Promise<boolean> {
  const now = Date.now();
  const saved = attempts.get(key);
  const entry = saved && saved.expiresAt > now ? saved : { failures: 0, expiresAt: 0 };
  if (entry.failures >= maxFailures) throw new AppError("too_many_attempts");
  // 先に失敗として数える。結果を待ってから数えると、同時に送れば制限をすり抜けられる。
  entry.failures += 1;
  entry.expiresAt = now + LOCK_MS;
  // 入れ直して末尾に移す。上限を超えたら、最も長く使われていないものから忘れる。
  attempts.delete(key);
  attempts.set(key, entry);
  if (attempts.size > MAX_ENTRIES) attempts.delete(attempts.keys().next().value!);

  const succeeded = await verify();
  // 成功した分だけを取り消す。全部を消すと、自分のアカウントで成功するたびに攻撃を続けられる。
  if (succeeded) entry.failures -= 1;
  return succeeded;
}
