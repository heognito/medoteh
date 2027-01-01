import { todaySettingsSchema } from "../../../../../contract/account.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import { changeTodaySettings } from "../../../../../server/services/accounts.ts";

/** 自分の「今日」の画面の見せ方を変える。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () =>
    changeTodaySettings(await requireLogin(), await readBody(request, todaySettingsSchema)),
  );
}
