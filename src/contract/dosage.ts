import { z } from "zod";
import { DAY_RULES, SITUATIONS, WEEKDAYS } from "../domain/dosage.ts";
import { idSchema } from "./common.ts";
import { mealRelationSchema, slotSchema, timingIconSchema } from "./timing.ts";

/** 量は、JavaScript の数値で誤差が出ないように、10 進の文字列で受け渡す。 */
export const amountSchema = z.string().regex(/^\d{1,6}(\.\d{1,5})?$/);

/** 同じ値が 2 度現れないか。 */
const isUnique = (values: readonly unknown[]) => new Set(values).size === values.length;

/** 飲む時刻と量。用意した時間帯（`slot`）か、自分の時刻（`timing`）のどちらか 1 つだけを持つ。 */
const doseSchema = z.object({
  slot: slotSchema.nullable(),
  timing: z.object({ id: z.int().positive() }).nullable(),
  /** 1 回の量。決めていなければ null。 */
  amount: amountSchema.nullable(),
});

/** 頓服の用法。時刻が決まっていないので、通知しない。 */
const asNeededSchema = z.object({
  kind: z.literal("as_needed"),
  /** どんなときに飲むか。 */
  situations: z.array(z.enum(SITUATIONS)).refine(isUnique),
  /** 用意した場面にないものを、利用者が書いた文。 */
  otherSituation: z.string().trim().min(1).max(50).nullable(),
  amount: amountSchema.nullable(),
  /** 1 日に飲んでよい回数。決めていなければ null。 */
  dailyLimit: z.int().min(1).max(24).nullable(),
  /** 次に飲むまでに空ける時間。決めていなければ null。 */
  intervalHours: z.int().min(1).max(72).nullable(),
});

/** 決まった時に飲む用法を、飲む時刻の形だけを変えて作る。 */
const scheduledSchemaOf = <Dose extends z.ZodType>(dose: Dose) =>
  z.object({
    kind: z.literal("scheduled"),
    /** 食事との関係。食事のある時間帯のすべてに使う。決めていなければ null。 */
    mealRelation: mealRelationSchema.nullable(),
    doses: z.array(dose).min(1).max(20),
    dayRule: z.enum(DAY_RULES),
    /** `weekdays` のときに飲む曜日。ほかでは空にする。 */
    weekdays: z.array(z.enum(WEEKDAYS)),
  });

/** 組み立てた用法の入力（R-11b、ADR-0009）。 */
export const dosageInputSchema = z.discriminatedUnion("kind", [
  scheduledSchemaOf(doseSchema.refine(({ slot, timing }) => (slot === null) !== (timing === null)))
    // 同じ時刻が 2 つあると、同じ回を 2 度飲む予定になる。
    .refine(({ doses }) => isUnique(doses.map(({ slot, timing }) => slot ?? timing?.id)))
    .refine(({ dayRule, weekdays }) => isUnique(weekdays) && (dayRule === "weekdays") === weekdays.length > 0),
  asNeededSchema,
]);

/** {@link dosageInputSchema} の型。 */
export type DosageInput = z.infer<typeof dosageInputSchema>;

/** 保存した用法。自分の時刻には、画面で見せる名前とアイコンを付ける。 */
export const dosageSchema = z.discriminatedUnion("kind", [
  scheduledSchemaOf(
    doseSchema.extend({
      timing: z.object({ id: idSchema, name: z.string(), icon: timingIconSchema }).nullable(),
    }),
  ),
  asNeededSchema,
]);

/** {@link dosageSchema} の型。 */
export type Dosage = z.infer<typeof dosageSchema>;

/** `POST /api/v1/dosage-presets` と `PUT /api/v1/dosage-presets/{id}` の入力。名前を付けて保存する用法（R-11c）。 */
export const dosagePresetInputSchema = z.object({
  name: z.string().trim().min(1).max(20),
  icon: timingIconSchema,
  dosage: dosageInputSchema,
});

/** {@link dosagePresetInputSchema} の型。 */
export type DosagePresetInput = z.infer<typeof dosagePresetInputSchema>;

/** 保存した用法。 */
export const dosagePresetSchema = dosagePresetInputSchema.extend({ id: idSchema, dosage: dosageSchema });

/** {@link dosagePresetSchema} の型。 */
export type DosagePreset = z.infer<typeof dosagePresetSchema>;

/** `GET /api/v1/dosage-presets` の応答。保存した順に並ぶ。 */
export const dosagePresetListSchema = z.object({ presets: z.array(dosagePresetSchema) });
