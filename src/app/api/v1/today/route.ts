import { requireLogin, respond } from "../../../../server/http.ts";
import { getToday } from "../../../../server/services/today.ts";

/** 今日飲む薬を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => getToday((await requireLogin()).user.id));
}
