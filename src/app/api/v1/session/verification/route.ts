import { verificationInputSchema } from "../../../../../contract/account.ts";
import { readBody, requireLogin, respond, siteOf } from "../../../../../server/http.ts";
import { verifyAgainWithPasskey } from "../../../../../server/services/passkeys.ts";
import { verifyAgain } from "../../../../../server/services/sessions.ts";

/** 重要な操作の前に、本人確認をやり直す。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => {
    const login = await requireLogin();
    const input = await readBody(request, verificationInputSchema);
    if ("password" in input) await verifyAgain(login, input.password);
    else await verifyAgainWithPasskey(login, input.passkey, siteOf(request));
  });
}
