import { waitingAnswerSchema } from "../../../../../contract/today.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../server/http.ts";
import { answerWaitingDose, cancelDose } from "../../../../../server/services/doses.ts";

/** 前の回と近すぎる回を、飲むかどうかに答える。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/doses/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const id = await readId(context.params);
    answerWaitingDose(user.id, id, await readBody(request, waitingAnswerSchema));
  });
}

/** 今日の「飲んだ」か「飲まなかった」の記録を取り消す。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/doses/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    cancelDose(user.id, await readId(context.params));
  });
}
