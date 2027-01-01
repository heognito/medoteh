import { fixedTimeZoneInputSchema } from "../../../../../../contract/prescription.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { fixTimeZone } from "../../../../../../server/services/travel.ts";

/** 薬を、元の場所の時刻のまま飲むか、今いる場所の時刻で飲むかを変える。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/medications/[id]/time-zone">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    fixTimeZone(user.id, id, await readBody(request, fixedTimeZoneInputSchema));
  });
}
