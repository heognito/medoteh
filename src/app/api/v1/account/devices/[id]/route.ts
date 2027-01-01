import { originOf, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { revokeDevice } from "../../../../../../server/services/sessions.ts";

/** 自分の端末を 1 台ログアウトさせる。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/account/devices/[id]">): Promise<Response> {
  return respond(request, async () => {
    const login = await requireLogin();
    revokeDevice(login, await readId(context.params), originOf(request));
  });
}
