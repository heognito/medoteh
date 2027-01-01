import { requireLogin, respond } from "../../../../server/http.ts";
import { listTrash } from "../../../../server/services/prescriptions.ts";

/** 自分のごみ箱の記録を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => listTrash((await requireLogin()).user.id));
}
