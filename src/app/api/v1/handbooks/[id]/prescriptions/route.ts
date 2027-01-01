import { prescriptionInputSchema } from "../../../../../../contract/prescription.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { createPrescription, listPrescriptions } from "../../../../../../server/services/prescriptions.ts";

type Context = RouteContext<"/api/v1/handbooks/[id]/prescriptions">;

/** ほかの人の手帳の、共有された記録を返す。 */
export function GET(request: Request, context: Context): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    return { prescriptions: listPrescriptions(user.id, await readId(context.params)) };
  });
}

/** ほかの人の手帳に、記録を登録する。 */
export function POST(request: Request, context: Context): Promise<Response> {
  return respond(
    request,
    async () => {
      const { user } = await requireLogin();
      const ownerId = await readId(context.params);
      return createPrescription(user.id, await readBody(request, prescriptionInputSchema), ownerId);
    },
    201,
  );
}
