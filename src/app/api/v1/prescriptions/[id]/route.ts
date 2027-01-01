import { prescriptionInputSchema } from "../../../../../contract/prescription.ts";
import { originOf, readBody, readId, requireLogin, respond } from "../../../../../server/http.ts";
import {
  getPrescription,
  trashPrescription,
  updatePrescription,
} from "../../../../../server/services/prescriptions.ts";

type Context = RouteContext<"/api/v1/prescriptions/[id]">;

/** 記録を 1 件返す。 */
export function GET(request: Request, context: Context): Promise<Response> {
  return respond(request, async () => getPrescription((await requireLogin()).user.id, await readId(context.params)));
}

/** 記録を直す。 */
export function PUT(request: Request, context: Context): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    return updatePrescription(user.id, id, await readBody(request, prescriptionInputSchema));
  });
}

/** 記録をごみ箱に入れる。 */
export function DELETE(request: Request, context: Context): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    trashPrescription(user.id, await readId(context.params), originOf(request));
  });
}
