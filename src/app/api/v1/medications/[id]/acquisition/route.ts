import { acquisitionSchema } from "../../../../../../contract/prescription.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { setAcquired } from "../../../../../../server/services/prescriptions.ts";

/** 薬の「未購入」と「購入済」を切り替える。 */
export function PUT(
  request: Request,
  context: RouteContext<"/api/v1/medications/[id]/acquisition">,
): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    const input = await readBody(request, acquisitionSchema);
    setAcquired(user.id, id, input.acquired);
    return input;
  });
}
