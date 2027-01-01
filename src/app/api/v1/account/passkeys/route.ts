import { newPasskeySchema } from "../../../../../contract/passkey.ts";
import { originOf, readBody, requireLogin, requireVerifiedLogin, respond, siteOf } from "../../../../../server/http.ts";
import { addPasskey, listOwnPasskeys } from "../../../../../server/services/passkeys.ts";

/** 登録したパスキーを返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => listOwnPasskeys(await requireLogin(), siteOf(request)));
}

/** ブラウザが作ったパスキーを登録する。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const login = await requireVerifiedLogin();
    await addPasskey(login, await readBody(request, newPasskeySchema), siteOf(request), originOf(request));
  });
}
