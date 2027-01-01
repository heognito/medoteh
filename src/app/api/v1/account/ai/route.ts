import { aiSwitchSchema } from "../../../../../contract/ai.ts";
import { readBody, requireLogin, requireVerifiedLogin, respond } from "../../../../../server/http.ts";
import { getAiSettings, switchAi } from "../../../../../server/services/ai-settings.ts";

/** 自分の、用法の AI 自動判別の設定を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => getAiSettings((await requireLogin()).user.id));
}

/** 用法の AI 自動判別を ON か OFF にする。外へ送り始める ON だけ、本人確認を求める。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    const { enabled } = await readBody(request, aiSwitchSchema);
    if (enabled) await requireVerifiedLogin();
    switchAi(user.id, enabled);
  });
}
