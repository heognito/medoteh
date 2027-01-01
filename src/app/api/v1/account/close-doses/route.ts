import { closeDosesSettingsSchema } from "../../../../../contract/account.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import { changeCloseDosesSettings } from "../../../../../server/services/accounts.ts";

/** 自分の、移った後に近すぎる回を確かめるかを変える。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () =>
    changeCloseDosesSettings(await requireLogin(), await readBody(request, closeDosesSettingsSchema)),
  );
}
