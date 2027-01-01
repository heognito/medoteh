import { statusInputSchema } from "../../../../../../contract/prescription.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { setMedicationStatus } from "../../../../../../server/services/stopping.ts";

/** 薬の服用をやめるか、再開する。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/medications/[id]/status">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    setMedicationStatus(user.id, id, await readBody(request, statusInputSchema));
  });
}
