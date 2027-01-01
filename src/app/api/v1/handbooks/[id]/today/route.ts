import { readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { getToday } from "../../../../../../server/services/today.ts";

/** ほかの人が今日飲む薬のうち、共有されたものを返す。 */
export function GET(request: Request, context: RouteContext<"/api/v1/handbooks/[id]/today">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    return getToday(user.id, await readId(context.params));
  });
}
