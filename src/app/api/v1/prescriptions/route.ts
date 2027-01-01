import { prescriptionInputSchema } from "../../../../contract/prescription.ts";
import { readBody, requireLogin, respond } from "../../../../server/http.ts";
import { createPrescription, listPrescriptions } from "../../../../server/services/prescriptions.ts";

/** 自分の処方と市販薬の記録を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => ({ prescriptions: listPrescriptions((await requireLogin()).user.id) }));
}

/** 処方か市販薬の記録を登録する。 */
export function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () => {
      const { user } = await requireLogin();
      return createPrescription(user.id, await readBody(request, prescriptionInputSchema));
    },
    201,
  );
}
