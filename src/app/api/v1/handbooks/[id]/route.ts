import { handbookNameSchema } from "../../../../../contract/share.ts";
import { originOf, readBody, readId, requireLogin, respond } from "../../../../../server/http.ts";
import { leaveHandbook, renameHandbook } from "../../../../../server/services/shares.ts";

/** 持ち主に、自分だけに見える表示名を付ける。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/handbooks/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    renameHandbook(user.id, await readId(context.params), (await readBody(request, handbookNameSchema)).name);
  });
}

/** 受けた共有を、自分から外す。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/handbooks/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    leaveHandbook(user.id, await readId(context.params), originOf(request));
  });
}
