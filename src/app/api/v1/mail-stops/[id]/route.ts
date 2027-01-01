import { readId, requireLogin, respond } from "../../../../../server/http.ts";
import { dismissMailStop } from "../../../../../server/services/shares.ts";

/** 薬の知らせが止まったことを、確かめたものとして消す。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/mail-stops/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    dismissMailStop(user.id, await readId(context.params));
  });
}
