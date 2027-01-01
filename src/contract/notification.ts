import { z } from "zod";
import { instantSchema } from "./common.ts";

/**
 * メールサーバーとの通信の守り方。
 * - `tls`: 初めから暗号化する。ポートは 465 が多い
 * - `starttls`: つないだ後で暗号化する。できなければ送らない。ポートは 587 が多い
 * - `none`: 暗号化しない。画面に警告を出す
 */
export const SMTP_SECURITIES = ["tls", "starttls", "none"] as const;

/** {@link SMTP_SECURITIES} の型。 */
export type SmtpSecurity = (typeof SMTP_SECURITIES)[number];

/**
 * メールを送れなかった理由。相手の応答の文は見せず、この中のどれかで伝える（S-29）。
 * - `address_not_allowed`: サーバー自身など、つないではいけない相手だった
 * - `insecure`: 暗号化する通信を始められなかった
 * - `sender_rejected`: 差出人のアドレスを断られた
 * - `recipient_rejected`: 宛先のアドレスを断られた
 * - `rejected`: ほかの理由で断られたか、メールサーバーではない相手だった
 */
export const MAIL_FAILURES = [
  "address_not_allowed",
  "unreachable",
  "timeout",
  "certificate",
  "insecure",
  "unauthorized",
  "sender_rejected",
  "recipient_rejected",
  "rejected",
] as const;

/** {@link MAIL_FAILURES} の型。 */
export type MailFailure = (typeof MAIL_FAILURES)[number];

/** 残量を知らせ始める日数として選べる範囲（R-35）。 */
export const LOW_STOCK_DAYS = { min: 1, max: 30, initial: 3 } as const;

/** メールアドレス。改行や、いくつもの宛先を書けない形だけを受け付ける（S-32）。 */
const mailAddress = z.email().max(254);

/** SMTP で送る 1 行の値。改行などの制御文字を断る。 */
const line = z
  .string()
  .min(1)
  .max(500)
  .refine((text) => !/\p{Cc}/u.test(text));

/** メールサーバーのうち、秘密でない項目。 */
const smtpConnectionSchema = z.object({
  /** 名前か IP アドレス。URL やポートは書けない。 */
  host: z
    .string()
    .trim()
    .max(253)
    .regex(/^[A-Za-z0-9._:-]+$/),
  port: z.int().min(1).max(65_535),
  security: z.enum(SMTP_SECURITIES),
  /** 認証しなければ null。 */
  userName: line.nullable(),
  /** 差出人のアドレス。 */
  sender: mailAddress,
});

/** {@link smtpConnectionSchema} の型。 */
export type SmtpConnection = z.infer<typeof smtpConnectionSchema>;

/** `PUT /api/v1/account/notifications/smtp` の入力。 */
export const smtpInputSchema = smtpConnectionSchema.extend({
  /** 書かなければ、登録済みのものを使い続ける。ユーザー名がなければ使わない。 */
  password: line.optional(),
});

/** {@link smtpInputSchema} の型。 */
export type SmtpInput = z.infer<typeof smtpInputSchema>;

/** `PUT /api/v1/account/notifications` の入力（R-32、R-34、R-35）。 */
export const notificationInputSchema = z.object({
  /** OFF で止まるのは送信だけで、残量の計算は続く。 */
  enabled: z.boolean(),
  /** 通知を受け取るアドレス。まだ決めていなければ null。 */
  address: mailAddress.nullable(),
  /** 服薬の時刻を知らせるか。 */
  doses: z.boolean(),
  /** 残量が少ないことを知らせるか。 */
  lowStock: z.boolean(),
  /** 残りが何日分になったら知らせるか。 */
  lowStockDays: z.int().min(LOW_STOCK_DAYS.min).max(LOW_STOCK_DAYS.max),
  /** 本文の薬の名前を隠すか。 */
  hideNames: z.boolean(),
});

/** {@link notificationInputSchema} の型。 */
export type NotificationInput = z.infer<typeof notificationInputSchema>;

/** `GET /api/v1/account/notifications` の応答。パスワードは返さず、登録済みかだけを伝える（S-30）。 */
export const notificationSettingsSchema = notificationInputSchema.extend({
  /** まだ設定していなければ null。 */
  smtp: smtpConnectionSchema.extend({ hasPassword: z.boolean() }).nullable(),
  /** 今のメールサーバーでの、最後の送信。まだなら null。`failure` が null なら送れた。 */
  lastResult: z.object({ at: instantSchema, failure: z.enum(MAIL_FAILURES).nullable() }).nullable(),
});

/** {@link notificationSettingsSchema} の型。 */
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;
