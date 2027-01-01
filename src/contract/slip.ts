import { z } from "zod";
import { PERSONAL_KINDS } from "../domain/personal.ts";
import { daySchema } from "./common.ts";
import { dosageFormSchema } from "./prescription.ts";

/** シールの項目 1 つ。 */
const slipItemSchema = z.object({
  /** 項目の名前。規格の用語か、画面で付けた文言。分からなければ null。 */
  label: z.string().nullable(),
  text: z.string(),
  /** 値が日付なら、その日。画面の言語の書き方で見せる。 */
  day: daySchema.nullable(),
  /** 個人に関わる項目なら、その種類。印刷するときに、種類ごとに黒塗りにできる。 */
  personal: z.enum(PERSONAL_KINDS).nullable(),
});

/** {@link slipItemSchema} の型。 */
export type SlipItem = z.infer<typeof slipItemSchema>;

/** 同じ用法で飲む薬のまとまり。 */
const slipGroupSchema = z.object({
  /** 剤形。書かれていなければ null。 */
  form: dosageFormSchema.nullable(),
  medicines: z.array(
    z.object({
      name: z.string(),
      /** 用量と単位。意味は剤形ごとに違う（docs/architecture/dose-engine.md）。 */
      amount: z.string().nullable(),
      /** この薬だけに掛かる補足と注意。 */
      notes: z.array(slipItemSchema),
    }),
  ),
  /** 用法と、その補足。 */
  usage: z.array(z.string()),
  /** 日数や回数。例: 14日分 */
  quantity: z.string().nullable(),
  notes: z.array(slipItemSchema),
});

/** {@link slipGroupSchema} の型。 */
export type SlipGroup = z.infer<typeof slipGroupSchema>;

/** お薬手帳に貼るシール 1 件分の内容（ADR-0012）。長ければ、画面で何枚かに分ける。 */
export const slipSchema = z.object({
  /** 調剤した日か、受診した日。 */
  day: daySchema.nullable(),
  patient: z.array(slipItemSchema),
  /** 処方した医療機関と医師。 */
  prescriber: z.array(slipItemSchema),
  groups: z.array(slipGroupSchema),
  notes: z.array(slipItemSchema),
  /** 調剤した薬局か医療機関と、薬剤師。 */
  dispenser: z.array(slipItemSchema),
});

/** {@link slipSchema} の型。 */
export type Slip = z.infer<typeof slipSchema>;
