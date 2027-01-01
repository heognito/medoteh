import { requireLogin, respond } from "../../../../server/http.ts";
import { listLicenses } from "../../../../server/services/licenses.ts";

/** このアプリと、一緒に配っているもののライセンスの一覧を返す。使っている版が分かるので、ログインを求める。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => {
    await requireLogin();
    return listLicenses();
  });
}
