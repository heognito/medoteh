import { smtpInputSchema } from "../../../../../../contract/notification.ts";
import { readBody, requireVerifiedLogin, respond } from "../../../../../../server/http.ts";
import { deleteSmtp, saveSmtp } from "../../../../../../server/services/notification-settings.ts";

/** 送信に使うメールサーバーを保存する。確かめるのは、テストメールの API で行う。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireVerifiedLogin();
    saveSmtp(user.id, await readBody(request, smtpInputSchema));
  });
}

/** メールサーバーとパスワードを消す。 */
export function DELETE(request: Request): Promise<Response> {
  return respond(request, async () => deleteSmtp((await requireVerifiedLogin()).user.id));
}
