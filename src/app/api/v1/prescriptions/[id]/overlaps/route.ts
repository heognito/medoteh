import { readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { listOverlaps } from "../../../../../../server/services/stopping.ts";

/** ほかの記録で、今も飲んでいる同じ名前の薬を返す。 */
export function GET(request: Request, context: RouteContext<"/api/v1/prescriptions/[id]/overlaps">): Promise<Response> {
  return respond(request, async () => listOverlaps((await requireLogin()).user.id, await readId(context.params)));
}
