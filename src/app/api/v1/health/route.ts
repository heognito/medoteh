import type { Health } from "../../../../contract/health.ts";
import { checkHealth } from "../../../../server/services/health.ts";

// ビルド時の結果を返し続けないよう、要求のたびに実行する。
export const dynamic = "force-dynamic";

/**
 * アプリの状態を返す。Docker のヘルスチェックも使うので、ログインを求めない。
 * @returns 正常なら 200、DB を使えなければ 503
 */
export function GET(): Response {
  const health: Health = checkHealth();
  return Response.json(health, { status: health.status === "ok" ? 200 : 503 });
}
