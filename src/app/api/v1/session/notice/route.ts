import { requireAnyLogin, respond } from "../../../../../server/http.ts";
import { acknowledgePasswordReset } from "../../../../../server/services/accounts.ts";

/** 管理者が認証の設定を変えたという知らせを、確認済みにする。 */
export function DELETE(request: Request): Promise<Response> {
  return respond(request, async () => acknowledgePasswordReset(await requireAnyLogin()));
}
