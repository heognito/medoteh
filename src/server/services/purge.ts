import type { AppDatabase } from "../db/client.ts";
import { deleteOldNotifications } from "../repositories/notifications.ts";
import { listPurgeableRecords, purgePrescription } from "../repositories/prescriptions.ts";
import * as repository from "../repositories/users.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 削除したアカウントと、ごみ箱の記録を、完全に消すまでの期間（R-45、R-47）。 */
export const RETENTION_MS = 30 * DAY_MS;

/** 済んだ通知の記録を残す期間。 */
const NOTIFICATION_RETENTION_MS = 30 * DAY_MS;

/** 操作の履歴を残す期間。 */
const AUDIT_RETENTION_MS = 365 * DAY_MS;

/**
 * 保存の期間を過ぎたものを、完全に消す。何度呼んでもよい。
 * @returns 消したアカウントと記録の数。アカウントと一緒に消した記録は数えない
 */
export function purgeExpired(database: AppDatabase): { accounts: number; records: number } {
  const now = Date.now();
  return database.transaction(
    (tx) => {
      const before = new Date(now - RETENTION_MS);
      const ids = repository.listPurgeableUsers(tx, before);
      for (const id of ids) repository.purgeUser(tx, id);
      // 履歴を指すので、履歴より先に消す。
      deleteOldNotifications(tx, new Date(now - NOTIFICATION_RETENTION_MS));
      repository.deleteOldAudit(tx, new Date(now - AUDIT_RETENTION_MS));
      const records = listPurgeableRecords(tx, before);
      for (const record of records) purgePrescription(tx, record);
      return { accounts: ids.length, records: records.length };
    },
    { behavior: "immediate" },
  );
}
