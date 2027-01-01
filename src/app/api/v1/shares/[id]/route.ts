import { shareUpdateSchema } from "../../../../../contract/share.ts";
import { originOf, readBody, readId, requireVerifiedLogin, respond } from "../../../../../server/http.ts";
import { deleteShare, updateShare } from "../../../../../server/services/shares.ts";

/** 自分が作った共有の、範囲、権限、期限を変える。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/shares/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireVerifiedLogin();
    updateShare(user, await readId(context.params), await readBody(request, shareUpdateSchema), originOf(request));
  });
}

/** 自分が作った共有をやめる。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/shares/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireVerifiedLogin();
    deleteShare(user, await readId(context.params), originOf(request));
  });
}
