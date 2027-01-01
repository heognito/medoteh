import { originOf, readId, requireVerifiedLogin, respond } from "../../../../../server/http.ts";
import { purgeTrashed } from "../../../../../server/services/prescriptions.ts";

/** ごみ箱の記録を完全に消す。元に戻せないので、最近の本人確認を求める（S-10）。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/trash/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireVerifiedLogin();
    purgeTrashed(user.id, await readId(context.params), originOf(request));
  });
}
