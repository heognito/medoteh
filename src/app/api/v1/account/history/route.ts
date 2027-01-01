import { requireLogin, respond } from "../../../../../server/http.ts";
import { listHistory } from "../../../../../server/services/sessions.ts";

/** 自分に関わる操作の履歴を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => listHistory(await requireLogin()));
}
