import { statusInputSchema } from "../../../../../../contract/prescription.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { setPrescriptionStatus } from "../../../../../../server/services/stopping.ts";

/** 処方の薬の服用を、まとめてやめるか、再開する。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/prescriptions/[id]/status">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    setPrescriptionStatus(user.id, id, await readBody(request, statusInputSchema));
  });
}
