import { codeReadingInputSchema } from "../../../../contract/code.ts";
import { readBody, requireLogin, respond } from "../../../../server/http.ts";
import { readCodeRecords } from "../../../../server/services/codes.ts";

/** QR の中身を読む。氏名を含むので URL には入れず、何も保存しないが POST で受け取る。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const { codes } = await readBody(request, codeReadingInputSchema);
    return readCodeRecords(user, codes);
  });
}
