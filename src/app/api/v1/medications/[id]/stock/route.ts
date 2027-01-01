import { stockInputSchema } from "../../../../../../contract/prescription.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { setStock } from "../../../../../../server/services/prescriptions.ts";

/** 今の残量から数え始めるか、数え直す。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/medications/[id]/stock">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    setStock(user.id, id, await readBody(request, stockInputSchema));
  });
}
