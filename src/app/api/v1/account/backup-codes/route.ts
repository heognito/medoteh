import { originOf, requireVerifiedLogin, respond } from "../../../../../server/http.ts";
import { renewBackupCodes } from "../../../../../server/services/accounts.ts";

/** 予備コードを作り直す。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => renewBackupCodes(await requireVerifiedLogin(), originOf(request)));
}
