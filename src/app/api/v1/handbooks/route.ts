import { requireLogin, respond } from "../../../../server/http.ts";
import { listHandbooks } from "../../../../server/services/shares.ts";

/** 共有を受けて、今見られる手帳と、止まった薬の知らせを返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => listHandbooks((await requireLogin()).user.id));
}
