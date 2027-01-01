import { issueTickToken, TICK_HEADER } from "./tick-token.ts";

/** 応答を待つ時間。長く止まっていた後は、反映する服薬が多くなるので長めにする。 */
const TIMEOUT_MS = 5 * 60 * 1000;

/**
 * 定期処理を、すぐに 1 回行い、その後も繰り返す（ADR-0001）。
 * 時間を計って API を呼ぶだけで、何をするかは決めない。前の処理が終わるまで、次を始めない。
 * @param port HTTP で待ち受けているポート
 * @param intervalSeconds 終わってから次を始めるまでの秒数
 */
export function startScheduler(port: number, intervalSeconds: number): void {
  const headers = { [TICK_HEADER]: issueTickToken() };
  const url = `http://127.0.0.1:${port}/api/internal/tick`;

  async function run(): Promise<void> {
    try {
      const response = await fetch(url, { method: "POST", headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) console.error("定期処理が失敗した:", response.status);
    } catch (error) {
      // 失敗しても次の回でまとめて反映するので、止めずに続ける。
      console.error("定期処理を呼べない:", error instanceof Error ? error.name : "");
    }
    setTimeout(() => void run(), intervalSeconds * 1000).unref();
  }
  void run();
}
