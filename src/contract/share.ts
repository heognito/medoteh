import { z } from "zod";
import { canAllowMail, isUsableCombination, SHARE_LEVELS, SHARE_MAILS } from "../domain/sharing.ts";
import { daySchema, idSchema, instantSchema } from "./common.ts";
import { editableSchema } from "./prescription.ts";

/** 1 人が作れる共有の数の上限。 */
export const MAX_SHARES = 100;
/** 範囲に選べる数の上限。記録、病気・症状、医療機関のそれぞれに使う。 */
const MAX_TARGETS = 500;

const targets = z.array(idSchema).max(MAX_TARGETS);

/** 項目を見せるか、編集もさせるか。 */
const level = z.enum(["none", ...SHARE_LEVELS]);

/**
 * 項目ごとの権限（R-42）。処方の内容を見せない共有は、何も見えないので作れない。
 * 選べる組み合わせは `src/domain/sharing.ts` で決める。
 */
export const sharePermissionsSchema = z.object({
  /** 処方の内容。薬、用法、日付、病院と薬局。 */
  content: z.enum(SHARE_LEVELS),
  /** 病気・症状。 */
  conditions: level,
  /** 金額。市販薬ごとの支払額も含む。 */
  payments: level,
  /** 服薬の予定と記録。 */
  schedule: level,
  /** 残量。 */
  stock: level,
  /** メモ。 */
  note: level,
});

/** {@link sharePermissionsSchema} の型。 */
export type SharePermissions = z.infer<typeof sharePermissionsSchema>;

/** 共有の範囲、権限、期限。 */
const shareFields = z.object({
  /** すべての記録が対象か。`false` なら、下の 3 つのどれかに当てはまる記録を対象にする（R-43）。 */
  whole: z.boolean(),
  prescriptionIds: targets,
  conditionIds: targets,
  institutionIds: targets,
  /** 記録の日付の範囲。両端を含む。null なら、その側を制限しない。 */
  fromDay: daySchema.nullable(),
  toDay: daySchema.nullable(),
  permissions: sharePermissionsSchema,
  /** 見える記録を、持ち主のごみ箱に入れてよいか（R-46）。 */
  deletable: z.boolean(),
  /** 相手が、薬の時刻と残量の知らせをメールで受け取ることを許すか（R-35c）。服薬の予定を見せない共有では `none` だけ。 */
  mail: z.enum(SHARE_MAILS),
  /** 使える最後の日。持ち主のタイムゾーンで読む。null なら無期限（R-44）。 */
  expiresOn: daySchema.nullable(),
});

/** 範囲の書き方が正しいかを調べる。「全部」と個別の指定を混ぜた入力は、どちらの意味か決まらないので断る。 */
const hasValidScope = ({ whole, prescriptionIds, conditionIds, institutionIds }: z.infer<typeof shareFields>) =>
  whole === (prescriptionIds.length + conditionIds.length + institutionIds.length === 0);

const hasUsablePermissions = ({ permissions }: z.infer<typeof shareFields>) => isUsableCombination(permissions);

const hasUsableMail = ({ mail, permissions }: z.infer<typeof shareFields>) =>
  mail === "none" || canAllowMail(permissions);

const hasValidDays = ({ fromDay, toDay }: z.infer<typeof shareFields>) =>
  fromDay === null || toDay === null || fromDay <= toDay;

/** `PUT /api/v1/shares/{id}` の入力。相手は変えられない。 */
export const shareUpdateSchema = shareFields
  .refine(hasValidScope, { path: ["whole"] })
  .refine(hasValidDays, { path: ["toDay"] })
  .refine(hasUsablePermissions, { path: ["permissions"] })
  .refine(hasUsableMail, { path: ["mail"] });

/** {@link shareUpdateSchema} の型。 */
export type ShareUpdate = z.infer<typeof shareUpdateSchema>;

/** `POST /api/v1/shares` の入力。 */
export const shareInputSchema = shareFields
  .extend({
    /** 相手のログイン名。大文字と小文字は区別しない。 */
    loginName: z.string().trim().min(1).max(50),
  })
  .refine(hasValidScope, { path: ["whole"] })
  .refine(hasValidDays, { path: ["toDay"] })
  .refine(hasUsablePermissions, { path: ["permissions"] })
  .refine(hasUsableMail, { path: ["mail"] });

/** {@link shareInputSchema} の型。 */
export type ShareInput = z.infer<typeof shareInputSchema>;

/** 自分が作った共有。 */
export const shareSchema = shareFields.extend({
  id: idSchema,
  /** 相手のログイン名。 */
  loginName: z.string(),
  /** 期限が切れているか。 */
  expired: z.boolean(),
});

/** {@link shareSchema} の型。 */
export type Share = z.infer<typeof shareSchema>;

/** `GET /api/v1/shares` の応答。作った順に並ぶ。 */
export const shareListSchema = z.object({
  shares: z.array(shareSchema),
  /** 範囲に選べる、自分の病気・症状と医療機関。記録は `GET /api/v1/prescriptions` から選ぶ。 */
  choices: z.object({
    conditions: z.array(z.object({ id: idSchema, name: z.string() })),
    institutions: z.array(z.object({ id: idSchema, kind: z.enum(["hospital", "pharmacy"]), name: z.string() })),
  }),
});

/** {@link shareListSchema} の型。 */
export type ShareList = z.infer<typeof shareListSchema>;

/** 受けた共有 1 件の、薬の知らせの状態。範囲や期限は含めない。 */
const handbookMailSchema = z.object({
  /** 共有の ID。 */
  id: idSchema,
  /** 共有された時点。同じ人からいくつも受けたときに、見分けるために使う。 */
  sharedAt: instantSchema,
  /** 持ち主が許しているか。許していなければ ON にできない。 */
  allowed: z.boolean(),
  /** 薬の名前を載せることも、持ち主が許しているか。 */
  named: z.boolean(),
  /** 自分が ON にしているか。 */
  enabled: z.boolean(),
});

/** 共有を受けて、今見られる、ほかの人の手帳。 */
export const handbookSchema = z.object({
  /** 持ち主の ID。 */
  id: idSchema,
  /** 持ち主のログイン名。 */
  loginName: z.string(),
  /** 受けた人が付けた表示名。付けていなければ null（R-49）。 */
  name: z.string().nullable(),
  /** 持ち主のタイムゾーン。飲む時刻を持ち主の時計で見せるために使う。予定を見る権限がなければ null。 */
  timeZone: z.string().nullable(),
  /** この手帳に足す記録で、自分が書ける項目。記録を足せなければ null。 */
  newRecord: editableSchema.nullable(),
  /** 受けた共有ごとの、薬の知らせの状態。共有された順に並ぶ。 */
  mails: z.array(handbookMailSchema),
});

/** {@link handbookSchema} の型。 */
export type Handbook = z.infer<typeof handbookSchema>;

/** 受けていた薬の知らせが止まったこと。自分で確かめるまで残る（ADR-0019）。 */
export const mailStopSchema = z.object({
  id: idSchema,
  /** 止まったときの、持ち主の表示名かログイン名。 */
  name: z.string(),
  stoppedAt: instantSchema,
});

/** {@link mailStopSchema} の型。 */
export type MailStop = z.infer<typeof mailStopSchema>;

/** `GET /api/v1/handbooks` の応答。手帳は共有を受けた順に、止まった知らせは新しい順に並ぶ。 */
export const handbookListSchema = z.object({
  handbooks: z.array(handbookSchema),
  mailStops: z.array(mailStopSchema),
});

/** {@link handbookListSchema} の型。 */
export type HandbookList = z.infer<typeof handbookListSchema>;

/** `PUT /api/v1/handbooks/{id}/mail` の入力。受けた共有 1 件の、薬の知らせを ON か OFF にする。 */
export const handbookMailInputSchema = z.object({ share: idSchema, enabled: z.boolean() });

/** {@link handbookMailInputSchema} の型。 */
export type HandbookMailInput = z.infer<typeof handbookMailInputSchema>;

/** `PUT /api/v1/handbooks/{id}` の入力。持ち主に付ける表示名。null なら消して、ログイン名に戻す。 */
export const handbookNameSchema = z.object({ name: z.string().trim().min(1).max(50).nullable() });
