import { readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { listChoices } from "../../../../../../server/services/prescriptions.ts";

/** ほかの人の手帳に記録を書くときの、入力の候補を返す。 */
export function GET(request: Request, context: RouteContext<"/api/v1/handbooks/[id]/choices">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    return listChoices(user.id, await readId(context.params));
  });
}
