import { ownTimingInputSchema } from "../../../../../contract/timing.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../server/http.ts";
import { deleteOwnTiming, updateOwnTiming } from "../../../../../server/services/timings.ts";

/** 自分の時刻を変える。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/timings/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    updateOwnTiming(user.id, await readId(context.params), await readBody(request, ownTimingInputSchema));
  });
}

/** 自分の時刻を消す。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/timings/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    deleteOwnTiming(user.id, await readId(context.params));
  });
}
