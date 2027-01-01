import { localeSchema } from "../../../../../contract/account.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import { changeLocale } from "../../../../../server/services/accounts.ts";

/** 自分の画面の言語を変える。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => changeLocale(await requireLogin(), await readBody(request, localeSchema)));
}
