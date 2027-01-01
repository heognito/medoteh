import { loginInputSchema } from "../../../../contract/account.ts";
import { currentLogin, originOf, readBody, respond, setSessionCookie } from "../../../../server/http.ts";
import { logIn } from "../../../../server/services/accounts.ts";
import { describeSession, logOut } from "../../../../server/services/sessions.ts";

/** ログインの状態を返す。ログインしていなくても呼べる。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => describeSession(await currentLogin()));
}

/** ログインする。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const input = await readBody(request, loginInputSchema);
    await setSessionCookie(request, await logIn(input, originOf(request)));
  });
}

/** ログアウトする。 */
export function DELETE(request: Request): Promise<Response> {
  return respond(request, async () => {
    logOut(await currentLogin(), originOf(request));
    await setSessionCookie(request, undefined);
  });
}
