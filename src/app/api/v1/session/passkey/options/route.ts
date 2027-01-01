import { respond, siteOf } from "../../../../../../server/http.ts";
import { startPasskeyLogin } from "../../../../../../server/services/passkeys.ts";

/** パスキーでログインするときに、ブラウザに渡す条件を返す。ログインしていなくても呼べる。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, () => startPasskeyLogin(siteOf(request)));
}
