import { totpConfirmationSchema } from "../../../../../contract/account.ts";
import { originOf, readBody, requireVerifiedLogin, respond } from "../../../../../server/http.ts";
import { confirmTotp, disableTotp, startTotp } from "../../../../../server/services/accounts.ts";

/** TOTP の登録を始め、鍵を返す。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => startTotp(await requireVerifiedLogin()));
}

/** 認証アプリのコードを確かめて TOTP を有効にし、予備コードを返す。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => {
    const login = await requireVerifiedLogin();
    const { code } = await readBody(request, totpConfirmationSchema);
    return confirmTotp(login, code, originOf(request));
  });
}

/** TOTP をやめる。 */
export function DELETE(request: Request): Promise<Response> {
  return respond(request, async () => disableTotp(await requireVerifiedLogin(), originOf(request)));
}
