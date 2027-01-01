import { setupInputSchema } from "../../../../contract/account.ts";
import { originOf, readBody, respond, setSessionCookie } from "../../../../server/http.ts";
import { setUpAdministrator } from "../../../../server/services/accounts.ts";

/** 最初の管理者を作り、そのままログインする。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const input = await readBody(request, setupInputSchema);
    await setSessionCookie(request, await setUpAdministrator(input, originOf(request)));
  });
}
