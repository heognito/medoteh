import { displaySchema } from "../../../../../contract/account.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import { changeDisplay } from "../../../../../server/services/accounts.ts";

/** 自分の画面のテーマと明るさを変える。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => changeDisplay(await requireLogin(), await readBody(request, displaySchema)));
}
