import { notificationInputSchema } from "../../../../../contract/notification.ts";
import { readBody, requireLogin, respond } from "../../../../../server/http.ts";
import {
  getNotificationSettings,
  saveNotificationSettings,
} from "../../../../../server/services/notification-settings.ts";

/** 自分の通知の設定を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => getNotificationSettings((await requireLogin()).user.id));
}

/** 通知の設定を変える。ON と OFF、宛先を変えるときだけ、本人確認を求める。 */
export function PUT(request: Request): Promise<Response> {
  return respond(request, async () => {
    const login = await requireLogin();
    saveNotificationSettings(login, await readBody(request, notificationInputSchema));
  });
}
