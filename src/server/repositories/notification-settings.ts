import { and, eq } from "drizzle-orm";
import type { MailFailure } from "../../contract/notification.ts";
import type { Executor } from "../db/client.ts";
import { notificationSettings, smtpSettings } from "../db/schema.ts";

/** 通知の設定の行。 */
export type NotificationSettingsRow = typeof notificationSettings.$inferSelect;
/** メールサーバーの行。 */
export type SmtpSettingsRow = typeof smtpSettings.$inferSelect;

/** 通知の設定を探す。一度も触っていなければ `undefined`。 */
export const findNotificationSettings = (db: Executor, userId: number): NotificationSettingsRow | undefined =>
  db.select().from(notificationSettings).where(eq(notificationSettings.userId, userId)).get();

/** 通知の設定を保存する。行がなければ作る。 */
export function saveNotificationSettings(db: Executor, values: NotificationSettingsRow): void {
  db.insert(notificationSettings)
    .values(values)
    .onConflictDoUpdate({ target: notificationSettings.userId, set: values })
    .run();
}

/** メールサーバーを探す。登録していなければ `undefined`。 */
export const findSmtpSettings = (db: Executor, userId: number): SmtpSettingsRow | undefined =>
  db.select().from(smtpSettings).where(eq(smtpSettings.userId, userId)).get();

/** メールサーバーを保存する。前の送信の結果は消す。 */
export function saveSmtpSettings(
  db: Executor,
  values: Pick<SmtpSettingsRow, "userId" | "connection" | "password" | "version">,
): void {
  const row = { ...values, sentAt: null, failure: null };
  db.insert(smtpSettings).values(row).onConflictDoUpdate({ target: smtpSettings.userId, set: row }).run();
}

/** メールサーバーを消す。 */
export function deleteSmtpSettings(db: Executor, userId: number): void {
  db.delete(smtpSettings).where(eq(smtpSettings.userId, userId)).run();
}

/** 送信の結果を残す。待つ間に設定が変わっていれば、何もしない。 */
export function recordSending(
  db: Executor,
  { userId, version }: Pick<SmtpSettingsRow, "userId" | "version">,
  sentAt: Date,
  failure: MailFailure | null,
): void {
  db.update(smtpSettings)
    .set({ sentAt, failure })
    .where(and(eq(smtpSettings.userId, userId), eq(smtpSettings.version, version)))
    .run();
}
