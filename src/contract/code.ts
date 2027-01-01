import { z } from "zod";
import { daySchema, idSchema } from "./common.ts";
import { dosageSchema } from "./dosage.ts";
import { dosageFormSchema, medicationKindSchema, prescriptionInputSchema, recordKindSchema } from "./prescription.ts";
import { slipSchema } from "./slip.ts";
import { medicationUnitSchema } from "./unit.ts";

/** 1 度に受け取る QR の数。分かれた QR も、この数まで集められる。 */
export const MAX_CODES = 16;

/**
 * QR の中身。文字コードを変えないよう、バイト列のまま Base64 で受け取る。
 * QR 1 つは 2,953 バイトまでで、コード連結では 16 個までつながる。その合計が入る長さにする。
 */
export const codesSchema = z.array(z.base64().min(1).max(64_000)).min(1).max(MAX_CODES);

/** `POST /api/v1/code-readings` の入力。 */
export const codeReadingInputSchema = z.object({ codes: codesSchema });

/** 読み取りで気づいた、確かめてほしいこと。意味は `src/codecs/codec.ts` の `CodeWarning` に書く。 */
export const codeWarningSchema = z.enum([
  "other_version",
  "unreadable_text",
  "bad_value",
  "missing_form",
  "missing_unit",
  "kept_in_original",
]);

/** 専用の欄がないので、メモに入れる項目。 */
export const codeRemarkSchema = z.object({
  kind: z.enum(["doctor", "pharmacist", "caution", "information", "leftover", "remark", "patient_note"]),
  /** 特定の薬についての項目なら、その薬の名前。 */
  medications: z.array(z.string()),
  text: z.string(),
});

/** 読み取った薬。利用者が確かめる前なので、登録済みの薬とは違い、分からない項目がある。 */
export const codeMedicationSchema = z.object({
  kind: medicationKindSchema,
  name: z.string(),
  dosageForm: dosageFormSchema,
  doseAmount: z.string().nullable(),
  unit: medicationUnitSchema.nullable(),
  /** 文の用法。 */
  usage: z.string(),
  /** 用法の文から作った候補（R-27）。利用者が選ぶまで使わない。迷わず読めなければ null。 */
  suggestedDosage: dosageSchema.nullable(),
  days: z.int().nullable(),
  /** 市販薬を飲んでいた期間。 */
  takenFrom: daySchema.nullable(),
  takenUntil: daySchema.nullable(),
});

/** 読み取った記録。1 つの QR に、複数の調剤日が入ることがある。 */
export const codeRecordSchema = z.object({
  /** 患者の氏名と、手帳の持ち主と同じ人か。持ち主を覚えていなければ `isHolder` は null。書かれていなければ全体が null。 */
  patient: z.object({ name: z.string(), isHolder: z.boolean().nullable() }).nullable(),
  kind: recordKindSchema,
  visitedOn: daySchema.nullable(),
  dispensedOn: daySchema.nullable(),
  hospital: z.string().nullable(),
  pharmacy: z.string().nullable(),
  /** 情報の提供だけのデータでは、空になる。 */
  medications: z.array(codeMedicationSchema),
  remarks: z.array(codeRemarkSchema),
  warnings: z.array(codeWarningSchema),
  /** 同じ内容の QR から登録した記録。まだなければ null。`trashed` なら、ごみ箱にある。 */
  registered: z.object({ id: idSchema, trashed: z.boolean() }).nullable(),
});

/** {@link codeRecordSchema} の型。 */
export type CodeRecord = z.infer<typeof codeRecordSchema>;

/** 分かれた QR のうち、読み終えたもの。 */
const codeProgressSchema = z.object({
  /** いくつに分かれているか。 */
  total: z.int(),
  /** 読み終えた番号。1 から数え、小さい順に並べる。 */
  read: z.array(z.int()),
});

/** {@link codeProgressSchema} の型。 */
export type CodeProgress = z.infer<typeof codeProgressSchema>;

/** `POST /api/v1/code-readings` の応答。 */
export const codeReadingSchema = z.object({
  /** 読み取った記録。`progress` があれば、空になる。 */
  records: z.array(codeRecordSchema),
  /** 分かれた QR が、まだ揃っていないときの状況。揃っていれば null。 */
  progress: codeProgressSchema.nullable(),
});

/** {@link codeReadingSchema} の型。 */
export type CodeReading = z.infer<typeof codeReadingSchema>;

/** `GET /api/v1/prescriptions/{id}/original` の応答。QR の原文。記録の持ち主だけが見られる（R-24a）。 */
export const codeOriginalSchema = z.object({
  /** 原文の順に並べた、見出しの付いた内容。見出しは規格の用語で、分からなければ null とする。 */
  sections: z.array(
    z.object({
      title: z.string().nullable(),
      items: z.array(
        z.object({
          label: z.string().nullable(),
          text: z.string(),
          /** 値が日付なら、その日。 */
          day: daySchema.nullable(),
        }),
      ),
    }),
  ),
  /** 文字コードだけを直した、元の文字。 */
  text: z.string(),
  /** 同じ原文を、印刷するためにお薬手帳のシールの形に並べたもの（R-24b）。 */
  slip: slipSchema,
});

/** {@link codeOriginalSchema} の型。 */
export type CodeOriginal = z.infer<typeof codeOriginalSchema>;

/** `POST /api/v1/code-imports` の入力。確かめた内容を、原文と一緒に登録する（R-24、R-25）。 */
export const codeImportInputSchema = z.object({
  /** 読み取りに使ったものと同じ中身。サーバーがもう一度読み、保存する原文を決める。 */
  codes: codesSchema,
  /** 読み取りの応答の `records` の、何番目か。0 から数える。 */
  record: z.int().min(0),
  /** 利用者が確かめ、直した内容。読み取った内容と違っていてもよい。 */
  prescription: prescriptionInputSchema,
});

/** {@link codeImportInputSchema} の型。 */
export type CodeImportInput = z.infer<typeof codeImportInputSchema>;
