import { requireVerifiedLogin, respond, siteOf } from "../../../../../../server/http.ts";
import { startPasskey } from "../../../../../../server/services/passkeys.ts";

/** パスキーの登録を始め、ブラウザに渡す条件を返す。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => startPasskey(await requireVerifiedLogin(), siteOf(request)));
}
