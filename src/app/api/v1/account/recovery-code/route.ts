import { originOf, requireVerifiedLogin, respond } from "../../../../../server/http.ts";
import { issueRecoveryCode } from "../../../../../server/services/accounts.ts";

/** 復旧コードを作る。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => issueRecoveryCode(await requireVerifiedLogin(), originOf(request)));
}
