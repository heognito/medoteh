import { codeImportInputSchema } from "../../../../contract/code.ts";
import { readBody, requireLogin, respond } from "../../../../server/http.ts";
import { importCodeRecord } from "../../../../server/services/codes.ts";

/** QR から読んだ記録を、確かめた内容で登録する。 */
export function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () => {
      const { user } = await requireLogin();
      return importCodeRecord(user.id, await readBody(request, codeImportInputSchema));
    },
    201,
  );
}
