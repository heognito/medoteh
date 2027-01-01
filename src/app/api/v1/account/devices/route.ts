import { originOf, requireLogin, respond } from "../../../../../server/http.ts";
import { listDevices, revokeOtherDevices } from "../../../../../server/services/sessions.ts";

/** ログイン中の端末を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => listDevices(await requireLogin()));
}

/** 今の端末のほかを、すべてログアウトさせる。 */
export function DELETE(request: Request): Promise<Response> {
  return respond(request, async () => revokeOtherDevices(await requireLogin(), originOf(request)));
}
