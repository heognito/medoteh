import * as prescription from "../../src/contract/prescription.ts";
import * as share from "../../src/contract/share.ts";
import * as timing from "../../src/contract/timing.ts";
import * as today from "../../src/contract/today.ts";
import type { Routes } from "./operation.ts";

/** 記録の共有と、共有を受けた手帳の API。 */
export const shares: Routes = {
  "/api/v1/shares": {
    get: { summary: "自分が作った共有を返す", output: share.shareListSchema },
    post: { summary: "自分の記録を、ほかの利用者に共有する", input: share.shareInputSchema, output: null },
  },
  "/api/v1/shares/{id}": {
    put: { summary: "共有の範囲、権限、期限を変える", input: share.shareUpdateSchema, output: null },
    delete: { summary: "共有をやめる", output: null },
  },
  "/api/v1/handbooks": {
    get: { summary: "共有を受けて、今見られる手帳と、止まった薬の知らせを返す", output: share.handbookListSchema },
  },
  "/api/v1/handbooks/{id}": {
    put: { summary: "手帳の持ち主に、自分だけに見える表示名を付ける", input: share.handbookNameSchema, output: null },
    delete: { summary: "受けた共有を、自分から外す", output: null },
  },
  "/api/v1/handbooks/{id}/mail": {
    put: {
      summary: "受けた共有 1 件の、薬の知らせを ON か OFF にする",
      input: share.handbookMailInputSchema,
      output: null,
    },
  },
  "/api/v1/mail-stops/{id}": {
    delete: { summary: "薬の知らせが止まったことを、確かめたものとして消す", output: null },
  },
  "/api/v1/handbooks/{id}/prescriptions": {
    get: { summary: "ほかの人の手帳の、共有された記録を返す", output: prescription.prescriptionListSchema },
    post: {
      summary: "ほかの人の手帳に、記録を登録する",
      input: prescription.prescriptionInputSchema,
      output: prescription.prescriptionSchema,
      status: 201,
    },
  },
  "/api/v1/handbooks/{id}/choices": {
    get: { summary: "ほかの人の手帳に記録を書くときの、入力の候補を返す", output: prescription.choicesSchema },
  },
  "/api/v1/handbooks/{id}/timings": {
    get: { summary: "ほかの人の、服用の時刻の設定と、足した時刻を返す", output: timing.timingsSchema },
  },
  "/api/v1/handbooks/{id}/today": {
    get: { summary: "ほかの人が今日飲む薬のうち、共有されたものを返す", output: today.todaySchema },
  },
};
