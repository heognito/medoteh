import { doseAnswersSchema, doseInputSchema } from "../../../../../../contract/today.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../../server/http.ts";
import { answerDoses, takeDose } from "../../../../../../server/services/doses.ts";

/** 頓服を、今飲んだことを記録する。 */
export function POST(request: Request, context: RouteContext<"/api/v1/medications/[id]/doses">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    takeDose(user.id, id, await readBody(request, doseInputSchema));
  });
}

/** 押し忘れた回に、飲んだかどうかをまとめて答える。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/medications/[id]/doses">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    answerDoses(user.id, id, await readBody(request, doseAnswersSchema));
  });
}
