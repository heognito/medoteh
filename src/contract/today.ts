import { z } from "zod";
import { daySchema, idSchema, instantSchema } from "./common.ts";
import { amountSchema, dosageSchema } from "./dosage.ts";
import { MAX_UNTAKEN, medicationStockSchema } from "./prescription.ts";
import { medicationUnitSchema } from "./unit.ts";
import { mealRelationSchema, slotSchema, timingIconSchema } from "./timing.ts";

/** 「今日」の画面に出す薬。 */
export const todayMedicationSchema = z.object({
  id: idSchema,
  prescriptionId: idSchema,
  name: z.string(),
  unit: medicationUnitSchema,
  /** 用法の補足か、文だけの用法。なければ空文字。 */
  usage: z.string(),
  /** 見ている人が、服薬を記録できるか。できなければ、`takable` の回は「まだ押していない」ことだけを表す。 */
  manageable: z.boolean(),
  /** 見ている人が、残量を数え直せるか。 */
  countable: z.boolean(),
});

/** 今日の 1 回分。用意した時間帯（`slot`）か、自分の時刻（`timing`）の回である。 */
export const todayDoseSchema = z.object({
  medication: todayMedicationSchema,
  /** 用法の中のどの回か。例: `slot:morning`。{@link takenDosesSchema} にそのまま渡す。 */
  key: z.string(),
  at: instantSchema,
  slot: slotSchema.nullable(),
  /** 食事との関係。 */
  relation: mealRelationSchema.nullable(),
  /** 自分の時刻。飲んだ後で消した時刻では null になる。 */
  timing: z.object({ name: z.string(), icon: timingIconSchema }).nullable(),
  /** 1 回の量。決めていなければ null で、残量は減らない。 */
  amount: amountSchema.nullable(),
  /** 「飲んだ」を押せるか。手動の管理が OFF なら、いつも false とする（R-13a）。 */
  takable: z.boolean(),
  /** 前の回と近すぎるので、飲むかの答えを待っているか（ADR-0015）。答えるまで残量は減らない。 */
  waiting: z.boolean(),
  /** 「飲んだ」の記録。押していなければ null。 */
  taken: z
    .object({
      id: idSchema,
      at: instantSchema,
      /** 取り消せるか。残量を数え直した後では、取り消せない。 */
      cancellable: z.boolean(),
    })
    .nullable(),
  /** 「飲まなかった」か「飲まない」と答えた記録（R-14d、R-52d）。答えていなければ null。 */
  skipped: z.object({ id: idSchema, cancellable: z.boolean() }).nullable(),
});

/** {@link todayDoseSchema} の型。 */
export type TodayDose = z.infer<typeof todayDoseSchema>;

/** 頓服の、今日の記録（R-18a）。 */
export const intakeSchema = z.object({
  /** 1 回の量。決めていなければ null で、記録するときに入力してもらう。 */
  amount: amountSchema.nullable(),
  /** 最後に飲んだ時点。前の日のものも含む。 */
  lastTakenAt: instantSchema.nullable(),
  /** 今日飲んだ分。早い順に並ぶ。 */
  taken: z.array(
    z.object({
      id: idSchema,
      at: instantSchema,
      amount: amountSchema,
      /** 取り消せるか。残量を数え直した後では、取り消せない。 */
      cancellable: z.boolean(),
    }),
  ),
});

/** 飲む時刻の決まっていない薬。頓服、外用薬、用法が文だけの薬など。 */
export const unscheduledMedicationSchema = z.object({
  medication: todayMedicationSchema,
  dosage: dosageSchema.nullable(),
  /** 残量。見る権限がなければ、項目ごと含めない。 */
  stock: medicationStockSchema.optional(),
  /** 頓服の記録。「飲んだ」を記録できない薬では null。 */
  intake: intakeSchema.nullable(),
});

/** {@link unscheduledMedicationSchema} の型。 */
export type UnscheduledMedication = z.infer<typeof unscheduledMedicationSchema>;

/** 「今日」の上で、答えを求める薬。 */
export const questionSchema = z.object({
  medication: todayMedicationSchema,
  /** 残量と、答えを求める回。 */
  stock: medicationStockSchema,
});

/** `GET /api/v1/today` の応答。残量を数えている薬だけが入る（R-19）。 */
export const todaySchema = z.object({
  /** どの日か（`YYYY-MM-DD`）。「1 日の終わり」までは、前の日のままとする。 */
  day: daySchema,
  /** 今日の回。早い順に並び、過ぎた回も入る。 */
  doses: z.array(todayDoseSchema),
  unscheduled: z.array(unscheduledMedicationSchema),
  /** 時差のある場所へ今日移り、飲む時刻が変わったか。医師や薬剤師への相談を案内する（ADR-0015）。 */
  timesMoved: z.boolean(),
  /** 残量がずれている薬（R-14a）。前の日の回も、答えるまで残る（R-14c）。`stock` の `untaken` は空でない。 */
  differences: z.array(questionSchema),
  /** 前の回と近すぎる回があり、飲むかを確かめる薬（R-52d）。`stock` の `waiting` は空でない。 */
  closeDoses: z.array(questionSchema),
});

/** {@link todaySchema} の型。 */
export type Today = z.infer<typeof todaySchema>;

/** `POST /api/v1/medications/{id}/doses` の入力。頓服を今飲んだことを記録する。 */
export const doseInputSchema = z.object({
  /** 飲んだ量。0 は受け付けない。 */
  amount: amountSchema.regex(/[1-9]/),
});

/** {@link doseInputSchema} の型。 */
export type DoseInput = z.infer<typeof doseInputSchema>;

/** `POST /api/v1/doses` の入力。今日の、予定された回を飲んだことを記録する。1 つでも記録できなければ、すべて記録しない。 */
export const takenDosesSchema = z.object({
  /** 飲んだ回。値は `GET /api/v1/today` の応答をそのまま送る。 */
  doses: z
    .array(z.object({ medicationId: idSchema, key: z.string().max(40), at: instantSchema }))
    .min(1)
    .max(100),
});

/** {@link takenDosesSchema} の型。 */
export type TakenDoses = z.infer<typeof takenDosesSchema>;

/** `PUT /api/v1/doses/{id}` の入力。前の回と近すぎる回を、飲むかどうか（R-52d）。 */
export const waitingAnswerSchema = z.object({ answer: z.enum(["take", "skip"]) });

/** {@link waitingAnswerSchema} の型。 */
export type WaitingAnswer = z.infer<typeof waitingAnswerSchema>;

/** `PUT /api/v1/medications/{id}/doses` の入力。押し忘れた回に、まとめて答える（R-14b）。1 つでも答えられなければ、すべて記録しない。 */
export const doseAnswersSchema = z.object({
  /** `taken` は飲んだことにし、`skipped` は飲まなかったことにする。 */
  answer: z.enum(["taken", "skipped"]),
  /** 答える回の ID。残量の `untaken` にあるものを送る。見せていない回に答えないよう、「すべて」とは送れない。 */
  doses: z.array(idSchema).min(1).max(MAX_UNTAKEN),
});

/** {@link doseAnswersSchema} の型。 */
export type DoseAnswers = z.infer<typeof doseAnswersSchema>;
