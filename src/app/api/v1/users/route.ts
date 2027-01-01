import { createUserInputSchema } from "../../../../contract/account.ts";
import { originOf, readBody, requireAdministrator, respond } from "../../../../server/http.ts";
import { createAccount, listAccounts } from "../../../../server/services/administration.ts";

/** アカウントの一覧を返す。管理者だけが使える。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => {
    await requireAdministrator(false);
    return listAccounts();
  });
}

/** アカウントを作る。管理者だけが使える。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const administrator = await requireAdministrator(true);
    await createAccount(administrator, await readBody(request, createUserInputSchema), originOf(request));
  });
}
