import { requireLogin, respond } from "../../../../../../server/http.ts";
import { sendTestMail } from "../../../../../../server/services/notification-settings.ts";

/** 自分のアドレスに、テストメールを送る。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => sendTestMail(await requireLogin()));
}
