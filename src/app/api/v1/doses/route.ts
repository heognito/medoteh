import { takenDosesSchema } from "../../../../contract/today.ts";
import { readBody, requireLogin, respond } from "../../../../server/http.ts";
import { takeScheduledDoses } from "../../../../server/services/doses.ts";

/** 今日の、予定された回を飲んだことをまとめて記録する。 */
export function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    takeScheduledDoses(user.id, await readBody(request, takenDosesSchema));
  });
}
