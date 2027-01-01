import * as prescription from "../../src/contract/prescription.ts";
import type { Routes } from "./operation.ts";

/** 記録と薬、ごみ箱の API。 */
export const records: Routes = {
  "/api/v1/choices": {
    get: { summary: "入力の候補を返す", output: prescription.choicesSchema },
  },
  "/api/v1/prescriptions": {
    get: { summary: "記録の一覧を返す", output: prescription.prescriptionListSchema },
    post: {
      summary: "記録を登録する",
      input: prescription.prescriptionInputSchema,
      output: prescription.prescriptionSchema,
      status: 201,
    },
  },
  "/api/v1/prescriptions/{id}": {
    get: { summary: "記録を返す", output: prescription.prescriptionSchema },
    put: {
      summary: "記録を直す",
      input: prescription.prescriptionInputSchema,
      output: prescription.prescriptionSchema,
    },
    delete: { summary: "記録をごみ箱に入れる", output: null },
  },
  "/api/v1/prescriptions/{id}/status": {
    put: { summary: "すべての薬の服用をやめるか、再開する", input: prescription.statusInputSchema, output: null },
  },
  "/api/v1/prescriptions/{id}/overlaps": {
    get: { summary: "ほかの記録で、今も飲んでいる同じ薬を返す", output: prescription.overlapsSchema },
  },
  "/api/v1/trash": {
    get: { summary: "ごみ箱の記録を返す", output: prescription.trashSchema },
  },
  "/api/v1/trash/{id}": {
    delete: { summary: "ごみ箱の記録を完全に消す", output: null },
  },
  "/api/v1/trash/{id}/restoration": {
    post: { summary: "ごみ箱の記録を元に戻す", output: null },
  },
  "/api/v1/medications/{id}/acquisition": {
    put: {
      summary: "未購入と購入済を切り替える",
      input: prescription.acquisitionSchema,
      output: prescription.acquisitionSchema,
    },
  },
  "/api/v1/medications/{id}/stock": {
    put: { summary: "今の残量から数え始めるか、数え直す", input: prescription.stockInputSchema, output: null },
  },
  "/api/v1/medications/{id}/status": {
    put: { summary: "服用をやめるか、再開する", input: prescription.statusInputSchema, output: null },
  },
  "/api/v1/medications/{id}/time-zone": {
    put: {
      summary: "元の場所の時刻のまま飲むかを変える",
      input: prescription.fixedTimeZoneInputSchema,
      output: null,
    },
  },
};
