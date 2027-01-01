import * as ai from "../../src/contract/ai.ts";
import * as code from "../../src/contract/code.ts";
import * as prescription from "../../src/contract/prescription.ts";
import type { Routes } from "./operation.ts";

/** QR の読み取りと登録の API。 */
export const codes: Routes = {
  "/api/v1/code-readings": {
    post: {
      summary: "QR の中身を読む。何も保存しない",
      input: code.codeReadingInputSchema,
      output: code.codeReadingSchema,
    },
  },
  "/api/v1/ai-suggestions": {
    post: {
      summary: "QR の薬 1 つの、用法の候補を AI に作らせる",
      input: ai.aiSuggestionInputSchema,
      output: ai.aiSuggestionSchema,
    },
  },
  "/api/v1/code-imports": {
    post: {
      summary: "QR から読んだ記録を、確かめた内容で登録する",
      input: code.codeImportInputSchema,
      output: prescription.prescriptionSchema,
      status: 201,
    },
  },
  "/api/v1/prescriptions/{id}/original": {
    get: { summary: "記録の QR の原文を返す。持ち主だけが見られる", output: code.codeOriginalSchema },
  },
};
