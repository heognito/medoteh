import { dosagePresetInputSchema } from "../../../../../contract/dosage.ts";
import { readBody, readId, requireLogin, respond } from "../../../../../server/http.ts";
import { deleteDosagePreset, updateDosagePreset } from "../../../../../server/services/dosages.ts";

/** 自分が保存した用法を変える。 */
export function PUT(request: Request, context: RouteContext<"/api/v1/dosage-presets/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    updateDosagePreset(user.id, await readId(context.params), await readBody(request, dosagePresetInputSchema));
  });
}

/** 自分が保存した用法を消す。 */
export function DELETE(request: Request, context: RouteContext<"/api/v1/dosage-presets/[id]">): Promise<Response> {
  return respond(request, async () => {
    const { user } = await requireLogin();
    deleteDosagePreset(user.id, await readId(context.params));
  });
}
