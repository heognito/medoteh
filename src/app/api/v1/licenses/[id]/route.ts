import { readId, requireLogin, respond } from "../../../../../server/http.ts";
import { getLicense } from "../../../../../server/services/licenses.ts";

/** ライセンスの文を 1 件返す。 */
export function GET(request: Request, { params }: RouteContext<"/api/v1/licenses/[id]">): Promise<Response> {
  return respond(request, async () => {
    await requireLogin();
    return getLicense(await readId(params));
  });
}
