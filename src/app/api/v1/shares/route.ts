import { shareInputSchema } from "../../../../contract/share.ts";
import { originOf, readBody, requireLogin, requireVerifiedLogin, respond } from "../../../../server/http.ts";
import { createShare, listShares } from "../../../../server/services/shares.ts";

/** 自分が作った共有を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => listShares((await requireLogin()).user));
}

/** 自分の記録を、ほかの利用者に共有する。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireVerifiedLogin();
    await createShare(user, await readBody(request, shareInputSchema), originOf(request));
  });
}
