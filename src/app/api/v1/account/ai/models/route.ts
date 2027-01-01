import { aiModelsInputSchema } from "../../../../../../contract/ai.ts";
import { readBody, requireVerifiedLogin, respond } from "../../../../../../server/http.ts";
import { listAiModels } from "../../../../../../server/services/ai-settings.ts";

/** 入力の途中の接続先で、使えるモデルを調べる。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireVerifiedLogin();
    return listAiModels(user.id, await readBody(request, aiModelsInputSchema));
  });
}
