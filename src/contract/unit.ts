import { z } from "zod";
import { UNIT_CODES, UNIT_GROUPS, UNIT_ICONS } from "../domain/unit.ts";
import { idSchema } from "./common.ts";

/** 単位と薬のアイコン。 */
export const unitIconSchema = z.enum(UNIT_ICONS);

/** 共通の単位の識別子。 */
export const unitCodeSchema = z.enum(UNIT_CODES);

/** 利用者が付ける単位の名前。薬の入力でも同じ規則を使う。 */
const unitNameSchema = z.string().trim().min(1).max(20);

/** `POST /api/v1/units` と `PUT /api/v1/units/{id}` の入力。 */
export const unitInputSchema = z.object({
  name: unitNameSchema,
  /** 用意したアイコンから選ぶ。画像は受け付けない（R-04a）。 */
  icon: unitIconSchema,
});

/** {@link unitInputSchema} の型。 */
export type UnitInput = z.infer<typeof unitInputSchema>;

/**
 * 薬の入力で単位を指す値（ADR-0002）。共通の単位は `code`、利用者の単位は `name` だけで表す。
 * まだない名前なら、利用者の単位として足す（R-04）。
 */
export const unitReferenceSchema = z
  .object({ code: unitCodeSchema.nullable(), name: unitNameSchema.nullable() })
  .refine(({ code, name }) => (code === null) !== (name === null));

/** 薬に付いた単位。画面は、`code` があれば翻訳した名前を、なければ `name` を見せる。 */
export const medicationUnitSchema = z.object({
  code: unitCodeSchema.nullable(),
  name: z.string().nullable(),
  /** 薬のアイコンとしても見せる（R-04a）。 */
  icon: unitIconSchema,
});

/** {@link medicationUnitSchema} の型。 */
export type MedicationUnit = z.infer<typeof medicationUnitSchema>;

/** 選べる単位。 */
export const unitSchema = medicationUnitSchema.extend({
  id: idSchema,
  /** 一覧での分類。`own` だけを変えたり消したりできる。 */
  group: z.enum(UNIT_GROUPS),
});

/** {@link unitSchema} の型。 */
export type Unit = z.infer<typeof unitSchema>;

/** `GET /api/v1/units` の応答。一覧に並べる順に返す。 */
export const unitListSchema = z.object({ units: z.array(unitSchema) });
