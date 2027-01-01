import { changePasswordInputSchema } from "../../../../../contract/account.ts";
import { originOf, readBody, requireAnyLogin, respond, setSessionCookie } from "../../../../../server/http.ts";
import { changePassword } from "../../../../../server/services/accounts.ts";

/** 自分のパスワードを変える。今のパスワードを一緒に確かめるので、別の本人確認は求めない。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => {
    const login = await requireAnyLogin();
    const input = await readBody(request, changePasswordInputSchema);
    await setSessionCookie(request, await changePassword(login, input, originOf(request)));
  });
}
