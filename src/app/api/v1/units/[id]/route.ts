import { unitInputSchema } from "../../../../../contract/unit.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../server/http.ts";
import { deleteUnit, updateUnit } from "../../../../../server/services/units.ts";

/** 自分の単位の名前とアイコンを変える。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/units/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    updateUnit(user.id, await readId(context.params), await readBody(request, unitInputSchema));
  });
}

/** 自分の単位を消す。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/units/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    deleteUnit(user.id, await readId(context.params));
  });
}
