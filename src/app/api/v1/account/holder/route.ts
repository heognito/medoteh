import { holderSchema } from "../../../../../contract/account.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import { changeHolder } from "../../../../../server/services/accounts.ts";

/** 自分の手帳の持ち主の氏名を覚えるか、忘れる。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => changeHolder(await requireLogin(), await readBody(request, holderSchema)));
}
