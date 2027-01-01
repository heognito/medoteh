import { aiSuggestionInputSchema } from "../../../../contract/ai.ts";
import { readBody, requireLogin, respond } from "../../../../server/http.ts";
import { suggestDosage } from "../../../../server/services/ai-suggestions.ts";

/** QR の薬 1 つの、用法の候補を AI に作らせる。QR の中身を URL に入れないように、POST で受け取る。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    return suggestDosage(user.id, await readBody(request, aiSuggestionInputSchema), request.signal);
  });
}
