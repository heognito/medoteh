import * as today from "../../src/contract/today.ts";
import type { Routes } from "./operation.ts";

/** 「今日」と、服薬の記録の API。 */
export const doses: Routes = {
  "/api/v1/today": {
    get: { summary: "今日飲む薬を返す", output: today.todaySchema },
  },
  "/api/v1/medications/{id}/doses": {
    post: { summary: "頓服を飲んだことを記録する", input: today.doseInputSchema, output: null },
    put: { summary: "押し忘れた回に、飲んだかどうかを答える", input: today.doseAnswersSchema, output: null },
  },
  "/api/v1/doses": {
    post: { summary: "予定された回を飲んだことを、まとめて記録する", input: today.takenDosesSchema, output: null },
  },
  "/api/v1/doses/{id}": {
    put: { summary: "前の回と近すぎる回を、飲むかどうかに答える", input: today.waitingAnswerSchema, output: null },
    delete: { summary: "今日の「飲んだ」か「飲まなかった」の記録を取り消す", output: null },
  },
};
