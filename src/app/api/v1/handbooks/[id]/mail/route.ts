import { handbookMailInputSchema } from "../../../../../../contract/share.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { setHandbookMail } from "../../../../../../server/services/shares.ts";

/** 受けた共有 1 件の、薬の知らせを ON か OFF にする。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/handbooks/[id]/mail">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    setHandbookMail(user.id, await readId(context.params), await readBody(request, handbookMailInputSchema));
  });
}
