import { randomUUID } from "node:crypto";
import {
  LOW_STOCK_DAYS,
  type MailFailure,
  type NotificationInput,
  type NotificationSettings,
  type SmtpInput,
} from "../../contract/notification.ts";
import { getDatabase } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { MailError, sendMail, type MailMessage } from "../mail/send.ts";
import { composeTest } from "../mail/text.ts";
import * as repository from "../repositories/notification-settings.ts";
import { seal, unseal } from "../secret-box.ts";
import { assertRecentlyVerified, type Login } from "./sessions.ts";

/** パスワードの暗号文を、本人の行だけで使えるようにするための文字列。 */
const passwordContext = (userId: number) => `smtp-password:${userId}`;

/** 自分の通知の設定を返す。パスワードは返さない（S-30）。 */
export function getNotificationSettings(userId: number): NotificationSettings {
  const db = getDatabase();
  const row = repository.findNotificationSettings(db, userId);
  const smtp = repository.findSmtpSettings(db, userId);
  return {
    enabled: Boolean(row?.enabledAt),
    address: row?.address ?? null,
    doses: row?.doses ?? true,
    lowStock: row?.lowStock ?? true,
    lowStockDays: row?.lowStockDays ?? LOW_STOCK_DAYS.initial,
    hideNames: row?.hideNames ?? false,
    smtp: smtp ? { ...smtp.connection, hasPassword: smtp.password !== null } : null,
    lastResult: smtp?.sentAt ? { at: smtp.sentAt.toISOString(), failure: smtp.failure } : null,
  };
}

/**
 * 通知の設定を保存する。
 * 盗まれた端末から、操作の知らせ（S-12）を止めたり、宛先をすり替えたりできないように、その 2 つには本人確認を求める。
 * @throws {AppError} `reauthentication_required`
 */
export function saveNotificationSettings(login: Login, { enabled, ...input }: NotificationInput): void {
  const userId = login.user.id;
  const db = getDatabase();
  const current = repository.findNotificationSettings(db, userId);
  const enabledAt = current?.enabledAt ?? null;
  if (enabled !== (enabledAt !== null) || input.address !== (current?.address ?? null)) assertRecentlyVerified(login);
  repository.saveNotificationSettings(db, {
    userId,
    ...input,
    enabledAt: enabled ? (enabledAt ?? new Date()) : null,
  });
}

/**
 * 送信に使うメールサーバーを保存する。
 * @throws {AppError} `smtp_password_required`。つなぐ相手か守り方を変えたときは、保存したパスワードを別の相手や弱い通信に渡さないよう、入れ直してもらう（S-30）
 */
export function saveSmtp(userId: number, { password, ...connection }: SmtpInput): void {
  const db = getDatabase();
  let sealed: string | null = null;
  if (connection.userName !== null) {
    if (password !== undefined) {
      sealed = seal(password, passwordContext(userId));
    } else {
      const row = repository.findSmtpSettings(db, userId);
      const isSameTarget = (["host", "port", "security", "userName"] as const).every(
        (key) => row?.connection[key] === connection[key],
      );
      if (!isSameTarget || !row?.password) throw new AppError("smtp_password_required");
      sealed = row.password;
    }
  }
  repository.saveSmtpSettings(db, { userId, connection, password: sealed, version: randomUUID() });
}

/** メールサーバーとパスワードを消す。通知の ON と宛先は残す。 */
export function deleteSmtp(userId: number): void {
  repository.deleteSmtpSettings(getDatabase(), userId);
}

/** 保存したパスワードを戻す。暗号化の鍵が変わって読めなければ、認証できないのと同じに扱う。 */
function openPassword({ userId, password }: repository.SmtpSettingsRow): string | null {
  if (password === null) return null;
  try {
    return unseal(password, passwordContext(userId));
  } catch {
    throw new MailError("unauthorized");
  }
}

/**
 * 登録したメールサーバーから 1 通を送り、結果を設定に残す。
 * @param now 送った時点として残す時点
 * @returns 送れなかった理由。送れたら `null`
 */
export async function sendAndRecord(
  smtp: repository.SmtpSettingsRow,
  to: string,
  message: MailMessage,
  now: Date,
): Promise<MailFailure | null> {
  let failure: MailFailure | null = null;
  try {
    await sendMail({ ...smtp.connection, password: openPassword(smtp) }, to, message);
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    failure = error.failure;
  }
  repository.recordSending(getDatabase(), smtp, now, failure);
  return failure;
}

/**
 * 自分のアドレスに、テストメールを送る（R-33）。通知が OFF でも送れる。
 * @returns 結果を含む、新しい設定
 * @throws {AppError} メールサーバーか宛先がなければ `not_found`
 */
export async function sendTestMail({ user }: Login): Promise<NotificationSettings> {
  const db = getDatabase();
  const smtp = repository.findSmtpSettings(db, user.id);
  const address = repository.findNotificationSettings(db, user.id)?.address;
  if (!smtp || !address) throw new AppError("not_found");
  await sendAndRecord(smtp, address, composeTest(user), new Date());
  return getNotificationSettings(user.id);
}
