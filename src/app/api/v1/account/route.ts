import { originOf, requireVerifiedLogin, respond, setSessionCookie } from "../../../../server/http.ts";
import { deleteAccount } from "../../../../server/services/accounts.ts";

/** 自分のアカウントを削除する。 */
export function DELETE(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireVerifiedLogin();
    deleteAccount(user.id, user.id, originOf(request));
    await setSessionCookie(request, undefined);
  });
}
