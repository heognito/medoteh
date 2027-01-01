import * as dosage from "../../src/contract/dosage.ts";
import * as timing from "../../src/contract/timing.ts";
import * as unit from "../../src/contract/unit.ts";
import type { Routes } from "./operation.ts";

/** 飲む時刻、保存した用法、単位の API。 */
export const dosages: Routes = {
  "/api/v1/account/timings": {
    put: { summary: "生活の時刻と間隔を変える", input: timing.timingSettingsSchema, output: null },
  },
  "/api/v1/timings": {
    get: { summary: "服用の時刻の設定と、自分の時刻を返す", output: timing.timingsSchema },
    post: {
      summary: "自分の時刻を足す",
      input: timing.ownTimingInputSchema,
      output: timing.ownTimingSchema,
      status: 201,
    },
  },
  "/api/v1/timings/{id}": {
    put: { summary: "自分の時刻を変える", input: timing.ownTimingInputSchema, output: null },
    delete: { summary: "自分の時刻を消す", output: null },
  },
  "/api/v1/dosage-presets": {
    get: { summary: "保存した用法を返す", output: dosage.dosagePresetListSchema },
    post: {
      summary: "用法を保存する",
      input: dosage.dosagePresetInputSchema,
      output: dosage.dosagePresetSchema,
      status: 201,
    },
  },
  "/api/v1/dosage-presets/{id}": {
    put: { summary: "保存した用法を変える", input: dosage.dosagePresetInputSchema, output: null },
    delete: { summary: "保存した用法を消す", output: null },
  },
  "/api/v1/units": {
    get: { summary: "選べる単位を返す", output: unit.unitListSchema },
    post: { summary: "自分の単位を足す", input: unit.unitInputSchema, output: unit.unitSchema, status: 201 },
  },
  "/api/v1/units/{id}": {
    put: { summary: "自分の単位を変える", input: unit.unitInputSchema, output: null },
    delete: { summary: "自分の単位を消す", output: null },
  },
};
