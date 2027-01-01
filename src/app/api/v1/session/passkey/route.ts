import { passkeySignatureSchema } from "../../../../../contract/passkey.ts";
import { originOf, readBody, respond, setSessionCookie, siteOf } from "../../../../../server/http.ts";
import { logInWithPasskey } from "../../../../../server/services/passkeys.ts";

/** パスキーでログインする。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const input = await readBody(request, passkeySignatureSchema);
    await setSessionCookie(request, await logInWithPasskey(input, siteOf(request), originOf(request)));
  });
}
