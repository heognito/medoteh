import { updateUserInputSchema } from "../../../../../contract/account.ts";
import { originOf, readBody, readId, requireAdministrator, respond } from "../../../../../server/http.ts";
import { deleteAccount } from "../../../../../server/services/accounts.ts";
import { updateAccount } from "../../../../../server/services/administration.ts";

type Context = RouteContext<"/api/v1/users/[id]">;

/** アカウントの停止、解除、再設定、管理者の変更、削除の取り消しをする。管理者だけが使える。 */
export function PATCH(request: Request, context: Context): Promise<Response> {
  return respond(request, async () => {
    const administrator = await requireAdministrator(true);
    const id = await readId(context.params);
    await updateAccount(administrator, id, await readBody(request, updateUserInputSchema), originOf(request));
  });
}

/** アカウントを削除する。管理者だけが使える。 */
export function DELETE(request: Request, context: Context): Promise<Response> {
  return respond(request, async () => {
    const administrator = await requireAdministrator(true);
    deleteAccount(administrator.user.id, await readId(context.params), originOf(request));
  });
}
