import { requireLogin, respond, siteOf } from "../../../../../../server/http.ts";
import { startPasskeyVerification } from "../../../../../../server/services/passkeys.ts";

/** パスキーで本人確認をするときに、ブラウザに渡す条件を返す。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => startPasskeyVerification(await requireLogin(), siteOf(request)));
}
