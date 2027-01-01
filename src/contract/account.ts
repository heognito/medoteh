import { z } from "zod";
import { ACCOUNT_LAYOUTS, APPEARANCES, THEMES, TODAY_ORDERS } from "../domain/display.ts";
import { LOCALES } from "../domain/locale.ts";
import { OVERDUE_MINUTES } from "../domain/schedule.ts";
import { isTimeZone } from "../domain/time-zone.ts";
import { idSchema, instantSchema } from "./common.ts";
import { passkeySignatureSchema } from "./passkey.ts";

/** 新しいパスワードの最短の長さ（S-06）。画面の入力欄も同じ値を使う。 */
export const PASSWORD_MIN_LENGTH = 15;
/** 上限は、長い入力でハッシュの計算を重くされるのを防ぐためにある。 */
export const PASSWORD_MAX_LENGTH = 128;

/** 新しく作るログイン名に使える文字。画面の入力欄の `pattern` にも使うので、文字列で持つ。 */
export const LOGIN_NAME_PATTERN = "[A-Za-z0-9._@+\\-]+";

/**
 * 新しく作るログイン名。全角の英字などは、NFKC で普通の字にそろえる。
 * 英数字と一部の記号に限る。スマホで日本語の入力に切り替えずに打て、似た形の別の文字も混ざらない（S-13）。
 * 前の版で作った、ほかの文字を含む名前でも、ログインはできる。
 */
const newLoginName = z
  .string()
  .trim()
  .normalize("NFKC")
  .max(50)
  .regex(new RegExp(`^${LOGIN_NAME_PATTERN}$`));
const newPassword = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);
/** ログインで受け取るパスワード。長さの規則は、推測の手がかりになるので調べない。 */
const givenPassword = z.string().max(PASSWORD_MAX_LENGTH);
/** TOTP、予備コード、復旧コードの入力。区切りや空白は、サーバーで取り除く。 */
const givenCode = z.string().trim().max(50);

/** `POST /api/v1/setup` の入力。 */
export const setupInputSchema = z.object({
  /** コンテナのログに出る 1 回限りのコード。 */
  code: z.string().trim().max(100),
  loginName: newLoginName,
  password: newPassword,
});

/** `POST /api/v1/session` の入力。 */
export const loginInputSchema = z.object({
  loginName: z.string().trim().normalize("NFKC").max(50),
  password: givenPassword,
  /** 2 要素認証のコードか予備コード。`second_factor_required` が返ったら付けて送り直す。 */
  code: givenCode.optional(),
});

/** `PUT /api/v1/session/verification` の入力。重要な操作の前の本人確認。パスワードかパスキーのどちらかを使う。 */
export const verificationInputSchema = z.union([
  z.object({ password: givenPassword }),
  z.object({ passkey: passkeySignatureSchema }),
]);

/** `PUT /api/v1/account/password` の入力。 */
export const changePasswordInputSchema = z.object({ currentPassword: givenPassword, newPassword });

/** `POST /api/v1/account/totp` の応答。鍵を渡すのは、このときだけとする。 */
export const totpSetupSchema = z.object({
  /** 認証アプリに手で入力するための鍵（Base32）。 */
  secret: z.string(),
  /** QR にする `otpauth://` の URI。 */
  uri: z.string(),
});

/** `PUT /api/v1/account/totp` の入力。認証アプリに出たコードで、登録を確かめる。 */
export const totpConfirmationSchema = z.object({ code: givenCode });

/** 新しく作ったコードの応答。もう一度見ることはできない。 */
export const issuedCodesSchema = z.object({ codes: z.array(z.string()) });

/** `PUT /api/v1/account/display` の入力。画面のテーマと明るさ、設定の見せ方（ADR-0020）。 */
export const displaySchema = z.object({
  theme: z.enum(THEMES),
  appearance: z.enum(APPEARANCES),
  accountLayout: z.enum(ACCOUNT_LAYOUTS),
});

/** `PUT /api/v1/account/locale` の入力。画面の言語（ADR-0002）。 */
export const localeSchema = z.object({ locale: z.enum(LOCALES) });

/** タイムゾーンの設定（ADR-0015）。 */
export const timeZoneSchema = z.object({
  /** 地域の名前。例: `Asia/Tokyo` */
  name: z.string(),
  /** 端末の位置から、画面が自動で決めるか。 */
  auto: z.boolean(),
});

/** `PUT /api/v1/account/time-zone` の入力。応答では、サーバーだけが知る名前でも画面が止まらないよう調べない。 */
export const timeZoneInputSchema = timeZoneSchema.extend({ name: z.string().max(64).refine(isTimeZone) });

/** {@link timeZoneSchema} の型。 */
export type TimeZone = z.infer<typeof timeZoneSchema>;

/** `PUT /api/v1/account/stock` の入力。残量の管理のしかた（ADR-0013）。 */
export const stockSettingsSchema = z.object({
  /** 手動の管理が ON か。ON なら、予定のある薬も「飲んだ」ボタンで記録し、自動とは別の残量を持つ。 */
  manual: z.boolean(),
  /** 予定の時刻から何分たっても「飲んだ」を押していなければ、ずれとして知らせるか（R-14）。手動の管理が OFF でも覚えておく。 */
  overdueMinutes: z.literal(OVERDUE_MINUTES),
});

/** {@link stockSettingsSchema} の型。 */
export type StockSettings = z.infer<typeof stockSettingsSchema>;

/** `PUT /api/v1/account/today` の入力。「今日」の画面の見せ方（R-19a）。 */
export const todaySettingsSchema = z.object({ order: z.enum(TODAY_ORDERS) });

/** {@link todaySettingsSchema} の型。 */
export type TodaySettings = z.infer<typeof todaySettingsSchema>;

/** `PUT /api/v1/account/close-doses` の入力。移った後に前の回と近すぎる回を、自動で減らさずに確かめるか（R-52d）。 */
export const closeDosesSettingsSchema = z.object({ confirm: z.boolean() });

/** {@link closeDosesSettingsSchema} の型。 */
export type CloseDosesSettings = z.infer<typeof closeDosesSettingsSchema>;

/** `PUT /api/v1/account/holder` の入力。この手帳の持ち主の氏名（R-26）。null なら忘れる。 */
export const holderSchema = z.object({ name: z.string().trim().min(1).max(100).nullable() });

/** {@link holderSchema} の型。 */
export type Holder = z.infer<typeof holderSchema>;

/** ログイン中の利用者。 */
export const currentUserSchema = z.object({
  id: idSchema,
  loginName: z.string(),
  isAdmin: z.boolean(),
  /** 管理者がパスワードか 2 要素認証を変え、本人がまだ確認していない。 */
  passwordWasReset: z.boolean(),
  /** 先にパスワードを変えなければ、ほかの API を使えない。 */
  mustChangePassword: z.boolean(),
  /** 復旧コードを受け取る必要がある（`MEDOTEH_PASSWORD_RESET=recovery-code`）。 */
  needsRecoveryCode: z.boolean(),
  /** 復旧コードを使う設定のサーバーか。本人が作り直すボタンを出すかを決める。 */
  recoveryCodeRequired: z.boolean(),
  /** TOTP を有効にしているか。 */
  totpEnabled: z.boolean(),
  /** パスキーを登録したドメイン名。今開いているものがあれば、本人確認にパスキーを使える。 */
  passkeyDomains: z.array(z.string()),
  display: displaySchema,
  locale: z.enum(LOCALES),
  /** `previous` は、今と時差のある、前にいた場所。まだ移っていなければ null（ADR-0015）。 */
  timeZone: timeZoneSchema.extend({ previous: z.string().nullable() }),
  stock: stockSettingsSchema,
  today: todaySettingsSchema,
  closeDoses: closeDosesSettingsSchema,
  /** 手帳の持ち主。管理者の一覧には出さない（R-41）。 */
  holder: holderSchema,
});

/** {@link currentUserSchema} の型。 */
export type CurrentUser = z.infer<typeof currentUserSchema>;

/** `GET /api/v1/session` の応答。 */
export const sessionSchema = z.object({
  /** `setup` は、管理者がまだいないことを表す。 */
  state: z.enum(["setup", "anonymous", "authenticated"]),
  user: currentUserSchema.nullable(),
  /** 動いているアプリの版。攻撃の手がかりになるので、ログインしていなければ `null` にする。 */
  version: z.string().nullable(),
});

/** {@link sessionSchema} の型。 */
export type Session = z.infer<typeof sessionSchema>;

/** `GET /api/v1/account/devices` の応答。最後に使った順に並ぶ。 */
export const deviceListSchema = z.object({
  devices: z.array(
    z.object({
      id: idSchema,
      device: z.string(),
      createdAt: instantSchema,
      lastUsedAt: instantSchema,
      /** 今使っている端末か。 */
      current: z.boolean(),
    }),
  ),
});

/** 共有の相手が、持ち主の記録に行った操作（S-37）。 */
export const SHARED_RECORD_ACTIONS = ["shared_record_added", "shared_record_changed", "shared_record_deleted"] as const;

/** 履歴に残す操作の種類。 */
export const AUDIT_ACTIONS = [
  "login",
  "login_failed",
  "locked",
  "logout",
  "password_changed",
  "password_reset",
  "totp_enabled",
  "totp_disabled",
  "backup_codes_issued",
  "recovery_code_issued",
  "passkey_added",
  "passkey_removed",
  "account_created",
  "account_disabled",
  "account_enabled",
  "account_unlocked",
  "account_deleted",
  "account_restored",
  "administrator_granted",
  "administrator_revoked",
  "record_deleted",
  "record_restored",
  "record_purged",
  "share_created",
  "share_changed",
  "share_removed",
  "share_left",
  ...SHARED_RECORD_ACTIONS,
] as const;

/** `GET /api/v1/account/history` の応答。新しい順に並ぶ。 */
export const historySchema = z.object({
  entries: z.array(
    z.object({
      id: idSchema,
      at: instantSchema,
      action: z.enum(AUDIT_ACTIONS),
      /** 本人ではない人（管理者）が行った操作か。 */
      byOther: z.boolean(),
      /** 共有の相手が記録に行った操作なら、その人のログイン名。アカウントが消えていれば null。ほかの操作では、項目ごと含めない。 */
      by: z.string().nullable().optional(),
      address: z.string(),
      device: z.string(),
    }),
  ),
});

/** 管理者が見るアカウント。記録に関わる情報は含めない（R-41）。 */
export const managedUserSchema = z.object({
  id: idSchema,
  loginName: z.string(),
  isAdmin: z.boolean(),
  /** 管理者が停止した。 */
  disabled: z.boolean(),
  /** ログインの失敗が続いて停止した。 */
  locked: z.boolean(),
  totpEnabled: z.boolean(),
  /** 削除したアカウントが、完全に消える時点。削除していなければ null。 */
  purgeAt: instantSchema.nullable(),
});

/** `GET /api/v1/users` の応答。 */
export const managedUserListSchema = z.object({
  users: z.array(managedUserSchema),
  /** 再設定に、本人の復旧コードが必要か。 */
  recoveryCodeRequired: z.boolean(),
});

/** `POST /api/v1/users` の入力。 */
export const createUserInputSchema = z.object({ loginName: newLoginName, password: newPassword });

/** `PATCH /api/v1/users/{id}` の入力。書いた項目だけを変える。 */
export const updateUserInputSchema = z.object({
  disabled: z.boolean().optional(),
  isAdmin: z.boolean().optional(),
  password: newPassword.optional(),
  /** ログインの失敗による停止を解除する。 */
  unlock: z.literal(true).optional(),
  /** 2 要素認証を外す。 */
  removeTotp: z.literal(true).optional(),
  /** 削除を取り消す。 */
  restore: z.literal(true).optional(),
  /** `password` と `removeTotp` に必要なことがある、本人の復旧コード。 */
  recoveryCode: givenCode.optional(),
});

/** `GET /api/v1/server-status` の応答。管理者だけが見られる。 */
export const serverStatusSchema = z.object({
  /** 使っている証明書。`none` は、HTTPS を提供していないことを表す。 */
  certificate: z.enum(["self_signed", "provided", "none"]),
  expiresAt: instantSchema.nullable(),
  /** 直したほうがよいこと。 */
  warnings: z.array(z.enum(["expired", "expires_soon", "incomplete_chain", "reload_failed"])),
});

/** {@link serverStatusSchema} の型。 */
export type ServerStatus = z.infer<typeof serverStatusSchema>;
