import { readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { getOriginal } from "../../../../../../server/services/codes.ts";

/** QR の原文を返す。記録の持ち主だけが見られる。 */
export function GET(request: Request, context: RouteContext<"/api/v1/prescriptions/[id]/original">): Promise<Response> {
  return respond(request, async () => getOriginal((await requireLogin()).user.id, await readId(context.params)));
}
