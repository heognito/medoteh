import { passkeyNameSchema } from "../../../../../../contract/passkey.ts";
import {
  originOf,
  readBody,
  readId,
  requireLogin,
  requireVerifiedLogin,
  respond,
} from "../../../../../../server/http.ts";
import { removePasskey, renameOwnPasskey } from "../../../../../../server/services/passkeys.ts";

/** パスキーの名前を変える。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/account/passkeys/[id]">): Promise<Response> {
  return respond(request, async () => {
    const login = await requireLogin();
    renameOwnPasskey(login, await readId(context.params), (await readBody(request, passkeyNameSchema)).name);
  });
}

/** パスキーを消す。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/account/passkeys/[id]">): Promise<Response> {
  return respond(request, async () => {
    const login = await requireVerifiedLogin();
    removePasskey(login, await readId(context.params), originOf(request));
  });
}
