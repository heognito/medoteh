import { aiCheckInputSchema } from "../../../../../../contract/ai.ts";
import { readBody, requireLogin, respond } from "../../../../../../server/http.ts";
import { checkAiConnection } from "../../../../../../server/services/ai-settings.ts";

/** 保存した AI の接続先を確かめる。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    return checkAiConnection(user.id, await readBody(request, aiCheckInputSchema));
  });
}
