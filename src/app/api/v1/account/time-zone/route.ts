import { timeZoneInputSchema } from "../../../../../contract/account.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import { changeTimeZone } from "../../../../../server/services/accounts.ts";

/** 自分のタイムゾーンと、その決め方を変える。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () =>
    changeTimeZone(await requireLogin(), await readBody(request, timeZoneInputSchema)),
  );
}
