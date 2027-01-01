import { requireLogin, respond } from "../../../../server/http.ts";
import { listChoices } from "../../../../server/services/prescriptions.ts";

/** 入力の候補（病気・症状、病院、薬局）を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => listChoices((await requireLogin()).user.id));
}
