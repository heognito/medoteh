import { timingSettingsSchema } from "../../../../../contract/timing.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import { changeTimingSettings } from "../../../../../server/services/timings.ts";

/** 自分の、生活の時刻と間隔を変える。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    changeTimingSettings(user.id, await readBody(request, timingSettingsSchema));
  });
}
