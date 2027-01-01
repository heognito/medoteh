import { getDatabase } from "../../../../server/db/client.ts";
import { notifyEveryone } from "../../../../server/services/notifications.ts";
import { settleEveryone } from "../../../../server/services/stock.ts";
import { matchesTickToken, TICK_HEADER } from "../../../../server/tick-token.ts";

/**
 * 定期処理（R-30）。コンテナの中のスケジューラーだけが呼ぶ。
 * 外からも届く場所にあるので、トークンが違えば、存在しないものとして断る（S-22）。
 */
export async function POST(request: Request): Promise<Response> {
  if (!matchesTickToken(request.headers.get(TICK_HEADER))) return new Response(null, { status: 404 });
  const now = new Date();
  const failures = settleEveryone(getDatabase(), now);
  if (failures > 0) console.error(`服薬を残量に反映できなかった利用者: ${failures}`);
  // 反映をコミットした後に送る。通知に失敗しても、残量は変わらない。
  const unnotified = await notifyEveryone(getDatabase(), now);
  if (unnotified > 0) console.error(`通知を処理できなかった利用者: ${unnotified}`);
  return new Response(null, { status: failures + unnotified > 0 ? 500 : 204 });
}
