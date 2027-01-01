import { and, eq } from "drizzle-orm";
import type { AiFailure } from "../../contract/ai.ts";
import type { Executor } from "../db/client.ts";
import { aiSettings } from "../db/schema.ts";

/** AI の設定の行。 */
export type AiSettingsRow = typeof aiSettings.$inferSelect;

/** 利用者の設定を探す。一度も触っていなければ `undefined`。 */
export const findAiSettings = (db: Executor, userId: number): AiSettingsRow | undefined =>
  db.select().from(aiSettings).where(eq(aiSettings.userId, userId)).get();

/** 書いた項目だけを保存する。行がなければ作る。 */
export function saveAiSettings(
  db: Executor,
  userId: number,
  changes: Partial<Omit<AiSettingsRow, "userId">>,
  initialVersion: string,
): void {
  db.insert(aiSettings)
    .values({ version: initialVersion, ...changes, userId })
    .onConflictDoUpdate({ target: aiSettings.userId, set: changes })
    .run();
}

/** 接続チェックの結果を残す。待つ間に設定が変わっていれば、何もしない。 */
export function recordAiCheck(
  db: Executor,
  userId: number,
  version: string,
  checkedAt: Date,
  checkFailure: AiFailure | null,
): void {
  db.update(aiSettings)
    .set({ checkedAt, checkFailure })
    .where(and(eq(aiSettings.userId, userId), eq(aiSettings.version, version)))
    .run();
}
