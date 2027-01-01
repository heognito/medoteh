import { aiConnectionInputSchema } from "../../../../../../contract/ai.ts";
import { readBody, requireVerifiedLogin, respond } from "../../../../../../server/http.ts";
import { deleteAiConnection, saveAiConnection } from "../../../../../../server/services/ai-settings.ts";

/** AI の接続先を保存する。確かめるのは、別の接続チェックの API で行う。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireVerifiedLogin();
    saveAiConnection(user.id, await readBody(request, aiConnectionInputSchema));
  });
}

/** AI の接続先と API キーを消す。 */
export function DELETE(request: Request): Promise<Response> {
  return respond(request, async () => deleteAiConnection((await requireVerifiedLogin()).user.id));
}
