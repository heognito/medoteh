import { stockSettingsSchema } from "../../../../../contract/account.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import { changeStockSettings } from "../../../../../server/services/accounts.ts";

/** 自分の、残量の管理のしかたを変える。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () =>
    changeStockSettings(await requireLogin(), await readBody(request, stockSettingsSchema)),
  );
}
