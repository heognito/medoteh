import { AiError } from "./error.ts";

/** 順番を待てる数の上限。1 件の記録に入る薬の数と合わせる。 */
const MAX_WAITING = 100;

/** 利用者ごとの、送っている数と待っている処理。再起動で消えてもよいので、メモリーだけに持つ。 */
const lines = new Map<number, { active: number; readonly waiting: Set<() => void> }>();

/**
 * 利用者ごとに、AI へ同時に送る数を制限する。家の機械で動く AI に、重い処理を重ねないためである。
 * 画面も同じ数に抑えるが、2 つの画面で開いたときのために、サーバーでも守る。
 * @param limit 同時に送ってよい数
 * @param signal 相手がいなくなったことの知らせ。待っていれば、列から外す
 * @param run 順番が来たら行う処理
 * @throws {AiError} 待つ数が多すぎれば `busy`、待つ間に相手がいなくなれば `unreachable`
 */
export async function inTurn<Result>(
  userId: number,
  limit: number,
  signal: AbortSignal,
  run: () => Promise<Result>,
): Promise<Result> {
  if (signal.aborted) throw new AiError("unreachable");
  const line = lines.get(userId) ?? { active: 0, waiting: new Set() };
  lines.set(userId, line);
  if (line.active < limit) {
    line.active += 1;
  } else {
    if (line.waiting.size >= MAX_WAITING) throw new AiError("busy");
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener("abort", leave);
        resolve();
      };
      const leave = () => {
        line.waiting.delete(start);
        reject(new AiError("unreachable"));
      };
      line.waiting.add(start);
      signal.addEventListener("abort", leave, { once: true });
    });
  }
  try {
    return await run();
  } finally {
    // 待っている処理があれば、数を減らさずに場所を譲る。
    const [next] = line.waiting;
    if (next) {
      line.waiting.delete(next);
      next();
    } else {
      line.active -= 1;
      if (line.active === 0) lines.delete(userId);
    }
  }
}
