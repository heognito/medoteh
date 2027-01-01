import { dosagePresetInputSchema } from "../../../../contract/dosage.ts";
import { readBody, requireLogin, respond } from "../../../../server/http.ts";
import { createDosagePreset, listDosagePresets } from "../../../../server/services/dosages.ts";

/** 自分が保存した用法を返す。 */
export function GET(request: Request): Promise<Response> {
  return respond(request, async () => ({ presets: listDosagePresets((await requireLogin()).user.id) }));
}

/** 用法を、名前を付けて保存する。 */
export function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () => createDosagePreset((await requireLogin()).user.id, await readBody(request, dosagePresetInputSchema)),
    201,
  );
}
