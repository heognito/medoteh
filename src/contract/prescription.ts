import { z } from "zod";
import { DOSAGE_FORMS } from "../domain/amount.ts";
import { dosageKindOf } from "../domain/dosage.ts";
import { MEDICATION_KINDS, RECORD_KINDS } from "../domain/kind.ts";
import { SHARE_ITEMS } from "../domain/sharing.ts";
import { STOP_REASONS } from "../domain/stopping.ts";
import { isTimeZone } from "../domain/time-zone.ts";
import { daySchema, idSchema, instantSchema } from "./common.ts";
import { amountSchema, dosageInputSchema, dosageSchema } from "./dosage.ts";
import { medicationUnitSchema, unitReferenceSchema } from "./unit.ts";

/** 記録の、編集できる範囲。 */
export const editableSchema = z.object({
  /** 編集できる項目。`schedule` があれば服薬を、`stock` があれば残量を記録できる。 */
  edit: z.array(z.enum(SHARE_ITEMS)),
  /** 購入、中止、時刻の場所を変えられるか。内容、予定、残量のすべてを編集できるときに限る。 */
  manage: z.boolean(),
});

/** {@link editableSchema} の型。 */
export type Editable = z.infer<typeof editableSchema>;

/** 服用をやめた理由。 */
export const stopReasonSchema = z.enum(STOP_REASONS);

/** 処方薬か市販薬か。 */
export const medicationKindSchema = z.enum(MEDICATION_KINDS);

/** 剤形。 */
export const dosageFormSchema = z.enum(DOSAGE_FORMS);

const name = z.string().trim().min(1).max(200);
/** 金額（円）。未入力は null とし、0 円と区別する。 */
export const yenSchema = z.int().min(0).max(100_000_000);

/** 初めに数える回の時点。null なら、今から次の回とする。 */
const firstDoseAt = instantSchema.nullable();

/** 記録の種類。受診か自己購入（ADR-0008）。 */
export const recordKindSchema = z.enum(RECORD_KINDS);

/** 薬 1 つ分の入力。 */
export const medicationInputSchema = z.object({
  /** 登録済みの薬を直すときの ID。新しい薬では null。 */
  id: idSchema.nullable(),
  /** 処方薬か市販薬か。 */
  kind: medicationKindSchema,
  name,
  dosageForm: dosageFormSchema,
  /** 用量。意味は剤形ごとに違う（docs/architecture/dose-engine.md）。1 日量と 1 回量は、`dosage` があれば計算で決まる。 */
  doseAmount: amountSchema.nullable(),
  unit: unitReferenceSchema,
  /** 組み立てた用法。文だけの用法と、用法のない薬では null。 */
  dosage: dosageInputSchema.nullable(),
  /** 文で書いた用法か、組み立てた用法の補足。 */
  usage: z.string().trim().max(500),
  /** 日数。屯服では回数。 */
  days: z.int().min(1).max(999).nullable(),
  /** 総量を直接決めるときの値。null なら用量と日数から計算する。 */
  totalOverride: amountSchema.nullable(),
  /** 購入済みか。false は未購入（R-05）。 */
  acquired: z.boolean(),
  /** 市販薬を買った店。受診の記録で null なら、記録の薬局で受け取ったものとする。処方薬では必ず null。 */
  shop: name.nullable(),
  /** 市販薬の購入日。処方薬では必ず null。 */
  purchasedOn: daySchema.nullable(),
  /** 市販薬の支払額。処方薬では必ず null。省略したときの扱いは {@link prescriptionInputSchema} と同じ。 */
  paidYen: yenSchema.nullable().optional(),
  /**
   * 残量の数え方。この保存で購入済になる薬にだけ使う。null なら数えない（例: 昔の記録）。
   * 総量が分からない薬は、指定しても数えられない。
   */
  tracking: z.object({ firstDoseAt }).nullable(),
});

/** 自己購入の記録では使わない項目。店、購入日、金額は薬ごとに持つ。 */
const VISIT_ONLY = ["visitedOn", "dispensedOn", "hospital", "pharmacy", "hospitalPaidYen", "pharmacyPaidYen"] as const;

/**
 * `POST /api/v1/prescriptions` と `PUT /api/v1/prescriptions/{id}` の入力。
 *
 * `optional` の項目を省略すると、今の値を残す。新しい記録では空になる。
 * 編集の権限がない項目は、値が見えないこともあるので、必ず省略する。書けば断る（ADR-0018）。
 */
export const prescriptionInputSchema = z
  .object({
    kind: recordKindSchema,
    /** 受診日。 */
    visitedOn: daySchema.nullable(),
    /** 調剤日。 */
    dispensedOn: daySchema.nullable(),
    hospital: name.nullable(),
    pharmacy: name.nullable(),
    conditions: z.array(name).max(20).optional(),
    hospitalPaidYen: yenSchema.nullable().optional(),
    pharmacyPaidYen: yenSchema.nullable().optional(),
    note: z.string().max(2000).optional(),
    medications: z.array(medicationInputSchema).min(1).max(100),
  })
  .superRefine((value, context) => {
    const reject = (path: (string | number)[], message: string) => context.addIssue({ code: "custom", path, message });
    if (value.kind === "visit" && value.visitedOn === null && value.dispensedOn === null) {
      // 記録の日付は共有の範囲にも使う（R-43）。自己購入だけは、これから買うときに日付がまだない。
      reject(["visitedOn"], "受診には受診日か調剤日が必要");
    }
    if (value.kind === "self_purchase") {
      for (const field of VISIT_ONLY) {
        if (value[field] != null) reject([field], "自己購入では使えない");
      }
    }
    value.medications.forEach(({ dosageForm, dosage }, index) => {
      const kind = dosageKindOf(dosageForm);
      if (dosage && kind && dosage.kind !== kind) reject(["medications", index, "dosage"], "剤形と用法が合わない");
    });
    value.medications.forEach((medication, index) => {
      if (medication.kind === "otc") return;
      if (value.kind === "self_purchase") reject(["medications", index, "kind"], "自己購入には市販薬だけを入れられる");
      for (const field of ["shop", "purchasedOn", "paidYen"] as const) {
        if (medication[field] != null) reject(["medications", index, field], "市販薬だけに使える");
      }
    });
  });

/** {@link prescriptionInputSchema} の型。 */
export type PrescriptionInput = z.infer<typeof prescriptionInputSchema>;

/** 一度に見せ、一度に答えられる、押し忘れた回の数の上限。長い間押さなかったときに、応答が大きくなりすぎないようにする。 */
export const MAX_UNTAKEN = 1000;

/** 待つ時間が過ぎても「飲んだ」を押していない回（R-14）。 */
export const untakenDoseSchema = z.object({
  id: idSchema,
  /** 予定の時点。 */
  at: instantSchema,
  /** 自動の残量から減らした量。残量が足りなかった回では、1 回の量より少ない。 */
  amount: amountSchema,
});

/** タイムゾーンが変わって前の回と近すぎるので、飲むかを確かめる回（R-52d、ADR-0015）。 */
export const waitingDoseSchema = z.object({
  /** 服薬の ID。`PUT /api/v1/doses/{id}` で答える。 */
  id: idSchema,
  at: instantSchema,
  /** 前の回を飲んだ時点。 */
  previousAt: instantSchema,
  amount: z.string(),
});

/** 薬の残量（R-10）。 */
export const medicationStockSchema = z.object({
  /** 自動の残量。"0" なら飲み終わっている。 */
  amount: z.string(),
  /** 手動の残量。手動の管理が OFF のときと、自動で減らない薬では null（ADR-0013）。 */
  manualAmount: z.string().nullable(),
  /** 予定の時刻に自動で減るか。頓服や、量を決めていない薬では減らない（R-18）。 */
  automatic: z.boolean(),
  /** 残りで飲める日数。1 日に満たない分は切り捨てる。自動で減らない薬では null。 */
  daysLeft: z.int().nullable(),
  /** 次に飲む時点。予定がなければ null。 */
  nextDoseAt: instantSchema.nullable().optional(),
  /** 押し忘れた回。早い順に並ぶ。手動の残量がない薬では、いつも空とする。予定を見る権限がなければ、項目ごと含めない。 */
  untaken: z.array(untakenDoseSchema).max(MAX_UNTAKEN).optional(),
  /** 飲むかを確かめる回。早い順に並び、答えるまで残量は減らない。予定を見る権限がなければ、項目ごと含めない。 */
  waiting: z.array(waitingDoseSchema).optional(),
});

/** {@link medicationStockSchema} の型。 */
export type MedicationStock = z.infer<typeof medicationStockSchema>;

/** 服用をやめた記録（R-17）。 */
export const stoppedSchema = z.object({
  at: instantSchema,
  reason: stopReasonSchema,
  /** 切り替え先の記録。選んでいないか、開けない記録なら null。 */
  switchedTo: z.object({ id: idSchema, recordedOn: daySchema.nullable(), medications: z.array(z.string()) }).nullable(),
  /** 処方の薬をまとめてやめたか。処方の単位で再開すると、まとめてやめた薬だけが戻る（R-17a）。 */
  together: z.boolean(),
});

/** 登録済みの薬。`optional` の項目の意味は {@link prescriptionSchema} と同じ。 */
export const medicationSchema = medicationInputSchema.omit({ tracking: true }).extend({
  id: idSchema,
  unit: medicationUnitSchema,
  dosage: dosageSchema.nullable(),
  /** 表示する総量。計算できなければ null。 */
  totalAmount: z.string().nullable(),
  /** 残量。数えていなければ null。 */
  stock: medicationStockSchema.nullable().optional(),
  /** 服用をやめていれば、その記録。やめていなければ null。予定を見る権限がなければ、項目ごと含めない。 */
  stopped: stoppedSchema.nullable().optional(),
  /** どこにいても、この地域の時刻で飲む（ADR-0015）。null なら、今いる場所の時刻で飲む。予定を見る権限がなければ、項目ごと含めない。 */
  fixedTimeZone: z.string().nullable().optional(),
  /** 記録を登録した後から足した薬か（R-17b）。 */
  added: z.boolean(),
  /** 金額なので、記録の支払額と同じ権限で隠す。 */
  paidYen: yenSchema.nullable().optional(),
});

/**
 * 登録済みの記録。
 * `optional` の項目は、閲覧の権限がなければ応答に含まれない（ADR-0018）。
 */
export const prescriptionSchema = z.object({
  id: idSchema,
  /** 手帳の持ち主の ID。自分の記録では null。 */
  owner: idSchema.nullable(),
  /** 見ている人ができること。画面が、使えない操作を出さないために使う。 */
  can: editableSchema.extend({
    /** ごみ箱に入れられるか。 */
    delete: z.boolean(),
  }),
  kind: recordKindSchema,
  visitedOn: daySchema.nullable(),
  dispensedOn: daySchema.nullable(),
  /** 記録の日付。受診では調剤日か受診日、自己購入では最も新しい購入日。まだ買っていなければ null。 */
  recordedOn: daySchema.nullable(),
  hospital: z.string().nullable(),
  pharmacy: z.string().nullable(),
  medications: z.array(medicationSchema),
  conditions: z.array(z.string()).optional(),
  payments: z
    .object({
      hospitalYen: yenSchema.nullable(),
      pharmacyYen: yenSchema.nullable(),
      /** 病院、薬局、市販薬ごとの額の合計（R-02）。すべて未入力なら null。 */
      totalYen: z.int().nullable(),
    })
    .optional(),
  note: z.string().optional(),
  /** QR の原文があるか。持ち主にだけ伝え、ほかの人には項目ごと含めない（R-24a）。 */
  hasOriginal: z.boolean().optional(),
});

/** {@link prescriptionSchema} の型。 */
export type Prescription = z.infer<typeof prescriptionSchema>;

/** `GET /api/v1/prescriptions` の応答。新しい順に並ぶ。 */
export const prescriptionListSchema = z.object({ prescriptions: z.array(prescriptionSchema) });

/** `GET /api/v1/trash` の応答。消した記録を、後から消した順に並べる。持ち主だけが見られる（R-45）。 */
export const trashSchema = z.object({
  records: z.array(
    z.object({
      id: idSchema,
      kind: recordKindSchema,
      recordedOn: daySchema.nullable(),
      hospital: z.string().nullable(),
      /** 薬の名前。どの記録かを見分けるために使う。 */
      medications: z.array(z.string()),
      /** 完全に消える時点。 */
      purgeAt: instantSchema,
    }),
  ),
});

/** {@link trashSchema} の型。 */
export type Trash = z.infer<typeof trashSchema>;

/** `PUT /api/v1/medications/{id}/acquisition` の入力と応答。 */
export const acquisitionSchema = z.object({ acquired: z.boolean() });

/** `PUT /api/v1/medications/{id}/stock` の入力。今の残量から数え始めるか、数え直す。 */
export const stockInputSchema = z.object({ amount: amountSchema, firstDoseAt });

/** {@link stockInputSchema} の型。 */
export type StockInput = z.infer<typeof stockInputSchema>;

/** `PUT /api/v1/medications/{id}/status` と `PUT /api/v1/prescriptions/{id}/status` の入力。服用をやめるか、再開する（R-17、R-17a）。 */
export const statusInputSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("stopped"),
      reason: stopReasonSchema,
      /** 切り替え先の記録の ID。理由が `switched` のときだけ指定できる。 */
      switchedTo: idSchema.nullable(),
    })
    .refine(({ reason, switchedTo }) => reason === "switched" || switchedTo === null, { path: ["switchedTo"] }),
  z.object({ status: z.literal("taking") }),
]);

/** {@link statusInputSchema} の型。 */
export type StatusInput = z.infer<typeof statusInputSchema>;

/** `PUT /api/v1/medications/{id}/time-zone` の入力。元の場所の時刻のまま飲むか（R-52d）。null なら、今いる場所の時刻で飲む。 */
export const fixedTimeZoneInputSchema = z.object({ timeZone: z.string().max(64).refine(isTimeZone).nullable() });

/** {@link fixedTimeZoneInputSchema} の型。 */
export type FixedTimeZoneInput = z.infer<typeof fixedTimeZoneInputSchema>;

/** `GET /api/v1/prescriptions/{id}/overlaps` の応答。ほかの記録で、今も飲んでいる同じ名前の薬（R-17c）。 */
export const overlapsSchema = z.object({
  medications: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      prescriptionId: idSchema,
      recordedOn: daySchema.nullable(),
      hospital: z.string().nullable(),
    }),
  ),
});

/** {@link overlapsSchema} の型。 */
export type Overlaps = z.infer<typeof overlapsSchema>;

/** `GET /api/v1/choices` の応答。入力の候補として使う、自分の名前の一覧。 */
export const choicesSchema = z.object({
  conditions: z.array(z.string()),
  hospitals: z.array(z.string()),
  pharmacies: z.array(z.string()),
});

/** {@link choicesSchema} の型。 */
export type Choices = z.infer<typeof choicesSchema>;
