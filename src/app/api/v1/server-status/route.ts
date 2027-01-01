import { requireAdministrator, respond } from "../../../../server/http.ts";
import { getTlsStatus } from "../../../../server/tls-status.ts";

/** 証明書の状態を返す。管理者だけが使える。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => {
    await requireAdministrator(false);
    return getTlsStatus();
  });
}
