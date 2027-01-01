import { originOf, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { restorePrescription } from "../../../../../../server/services/prescriptions.ts";

/** ごみ箱の記録を元に戻す。 */
export function POST(request: Request, context: RouteContext<"/api/v1/trash/[id]/restoration">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    restorePrescription(user.id, await readId(context.params), originOf(request));
  });
}
