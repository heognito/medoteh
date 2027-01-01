import { ownTimingInputSchema } from "../../../../contract/timing.ts";
import { readBody, requireLogin, respond } from "../../../../server/http.ts";
import { createOwnTiming, getTimings } from "../../../../server/services/timings.ts";

/** 自分の、服用の時刻の設定と、足した時刻を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => getTimings((await requireLogin()).user.id));
}

/** 自分の時刻を足す。 */
export function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () => createOwnTiming((await requireLogin()).user.id, await readBody(request, ownTimingInputSchema)),
    201,
  );
}
