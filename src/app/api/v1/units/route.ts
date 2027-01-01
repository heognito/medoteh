import { unitInputSchema } from "../../../../contract/unit.ts";
import { readBody, requireLogin, respond } from "../../../../server/http.ts";
import { createUnit, listUnits } from "../../../../server/services/units.ts";

/** 選べる単位の一覧を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => ({ units: listUnits((await requireLogin()).user.id) }));
}

/** 自分の単位を足す。 */
export function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () => createUnit((await requireLogin()).user.id, await readBody(request, unitInputSchema)),
    201,
  );
}
