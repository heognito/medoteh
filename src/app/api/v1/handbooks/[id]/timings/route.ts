import { readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { getTimings } from "../../../../../../server/services/timings.ts";

/** ほかの人の、服用の時刻の設定と、足した時刻を返す。用法を組み立てるために使う。 */
export function GET(request: Request, context: RouteContext<"/api/v1/handbooks/[id]/timings">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    return getTimings(user.id, await readId(context.params));
  });
}
