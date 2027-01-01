import { z } from "zod";
import {
  DAY_ENDS,
  MAX_OFFSET_MINUTES,
  MEAL_RELATIONS,
  MEAL_SLOTS,
  OFFSETS,
  SLOTS,
  TIMING_ICONS,
} from "../domain/timing.ts";
import { idSchema } from "./common.ts";

/** 時刻と用法に付けるアイコン。 */
export const timingIconSchema = z.enum(TIMING_ICONS);

/** 食事との関係。 */
export const mealRelationSchema = z.enum(MEAL_RELATIONS);

/** 飲む時間帯。 */
export const slotSchema = z.enum(SLOTS);

/** 時計の時刻（`HH:MM`）。利用者のタイムゾーンで読む。 */
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** `PUT /api/v1/account/timings` の入力。 */
export const timingSettingsSchema = z.object({
  /** 生活の時刻。 */
  times: z.record(slotSchema, timeSchema),
  /** 生活の時刻からの間隔（分）。 */
  offsets: z.record(z.enum(OFFSETS), z.int().min(0).max(MAX_OFFSET_MINUTES)),
  /** 個別に決めた時刻。計算した時刻より優先する。 */
  overrides: z
    .array(z.object({ slot: z.enum(MEAL_SLOTS), relation: mealRelationSchema, time: timeSchema }))
    // 同じ場所に 2 つの時刻があると、どちらを使うか決まらない。
    .refine((items) => new Set(items.map(({ slot, relation }) => `${slot} ${relation}`)).size === items.length),
  /** 0 時を過ぎた服用を、いつまで前の日の分とするか。この時刻も含める。 */
  dayEnd: z.enum(DAY_ENDS),
});

/** {@link timingSettingsSchema} の型。 */
export type TimingSettingsInput = z.infer<typeof timingSettingsSchema>;

/** `POST /api/v1/timings` と `PUT /api/v1/timings/{id}` の入力。利用者が足す、自分の時刻。 */
export const ownTimingInputSchema = z.object({
  name: z.string().trim().min(1).max(20),
  icon: timingIconSchema,
  time: timeSchema,
});

/** {@link ownTimingInputSchema} の型。 */
export type OwnTimingInput = z.infer<typeof ownTimingInputSchema>;

/** 自分の時刻。 */
export const ownTimingSchema = ownTimingInputSchema.extend({ id: idSchema });

/** {@link ownTimingSchema} の型。 */
export type OwnTiming = z.infer<typeof ownTimingSchema>;

/** `GET /api/v1/timings` の応答。 */
export const timingsSchema = z.object({
  settings: timingSettingsSchema,
  /** 自分の時刻。1 日の中で早い順に並ぶ。 */
  own: z.array(ownTimingSchema),
});

/** {@link timingsSchema} の型。 */
export type Timings = z.infer<typeof timingsSchema>;
