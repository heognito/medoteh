import { and, asc, eq, inArray, isNotNull, lt, lte, ne } from "drizzle-orm";
import type { Executor } from "../db/client.ts";
import { auditLogs, notifications, notificationSettings, smtpSettings, users } from "../db/schema.ts";
import type { NotificationSettingsRow, SmtpSettingsRow } from "./notification-settings.ts";
import type { UserRow } from "./users.ts";

/** `notifications` の 1 行。 */
export type NotificationRow = typeof notifications.$inferSelect;

/** メールを受け取る利用者と、その設定。 */
export interface Recipient {
  readonly user: UserRow;
  readonly settings: NotificationSettingsRow & { readonly enabledAt: Date; readonly address: string };
  readonly smtp: SmtpSettingsRow;
}

/** 知らせることを足す。同じものがすでにあれば、何もしない。 */
export function insertNotification(db: Executor, values: typeof notifications.$inferInsert): void {
  db.insert(notifications).values(values).onConflictDoNothing().run();
}

/** 通知が ON で、宛先とメールサーバーが揃っている利用者を返す。停止中と削除したアカウントも含める。 */
export function listRecipients(db: Executor): Recipient[] {
  return db
    .select({ user: users, settings: notificationSettings, smtp: smtpSettings })
    .from(notificationSettings)
    .innerJoin(users, eq(users.id, notificationSettings.userId))
    .innerJoin(smtpSettings, eq(smtpSettings.userId, notificationSettings.userId))
    .where(and(isNotNull(notificationSettings.enabledAt), isNotNull(notificationSettings.address)))
    .all()
    .map(({ settings, ...row }) => ({
      ...row,
      settings: { ...settings, enabledAt: settings.enabledAt!, address: settings.address! },
    }));
}

/** 今試してよい通知を、起きた順に返す。 */
export function listDueNotifications(db: Executor, userId: number, now: Date): NotificationRow[] {
  return db
    .select()
    .from(notifications)
    .where(
      and(eq(notifications.userId, userId), eq(notifications.state, "pending"), lte(notifications.nextAttemptAt, now)),
    )
    .orderBy(asc(notifications.dueAt), asc(notifications.id))
    .all();
}

/** 通知の、指定した列だけを変える。 */
export function updateNotifications(
  db: Executor,
  ids: readonly number[],
  values: Partial<Pick<NotificationRow, "state" | "attempts" | "nextAttemptAt">>,
): void {
  db.update(notifications)
    .set(values)
    .where(inArray(notifications.id, [...ids]))
    .run();
}

/** 残量が少ないことを、その利用者にもう知らせたか、知らせようとしている予定の ID を返す。 */
export function listNoticedSchedules(db: Executor, userId: number, scheduleIds: readonly number[]): Set<number> {
  const rows = db
    .select({ id: notifications.scheduleId })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), inArray(notifications.scheduleId, [...scheduleIds])))
    .all();
  return new Set(rows.map(({ id }) => id!));
}

/** 指定した履歴を、古い順に返す。 */
export function listAuditByIds(db: Executor, ids: readonly number[]): (typeof auditLogs.$inferSelect)[] {
  return db
    .select()
    .from(auditLogs)
    .where(inArray(auditLogs.id, [...ids]))
    .orderBy(asc(auditLogs.id))
    .all();
}

/** 指定した時点より古い通知を消す。残量の通知は、同じ予定でもう一度知らせないために残す。 */
export function deleteOldNotifications(db: Executor, before: Date): void {
  db.delete(notifications)
    .where(and(lt(notifications.dueAt, before), ne(notifications.kind, "low_stock")))
    .run();
}
