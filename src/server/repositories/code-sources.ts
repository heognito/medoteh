import { and, eq, inArray } from "drizzle-orm";
import type { Executor } from "../db/client.ts";
import { codeSources, prescriptions } from "../db/schema.ts";

/** QR から登録した記録の原文を保存する。 */
export function insertCodeSource(db: Executor, values: typeof codeSources.$inferInsert): void {
  db.insert(codeSources).values(values).run();
}

/** 記録の原文を、権限を決めるための列と一緒に読む。手で入力した記録では `undefined`。 */
export const findCodeSource = (db: Executor, prescriptionId: number) =>
  db
    .select({
      codec: codeSources.codec,
      payload: codeSources.payload,
      userId: prescriptions.userId,
      deletedAt: prescriptions.deletedAt,
    })
    .from(codeSources)
    .innerJoin(prescriptions, eq(prescriptions.id, codeSources.prescriptionId))
    .where(eq(codeSources.prescriptionId, prescriptionId))
    .get();

/** 同じ原文から登録した、利用者の記録を探す。鍵は原文のハッシュ。ごみ箱の記録も含める。 */
export function findRecordsByDigest(
  db: Executor,
  userId: number,
  digests: readonly string[],
): Map<string, { id: number; deletedAt: Date | null }> {
  const rows = db
    .select({ digest: codeSources.digest, id: prescriptions.id, deletedAt: prescriptions.deletedAt })
    .from(codeSources)
    .innerJoin(prescriptions, eq(prescriptions.id, codeSources.prescriptionId))
    .where(and(eq(codeSources.userId, userId), inArray(codeSources.digest, [...digests])))
    .all();
  return new Map(rows.map(({ digest, ...record }) => [digest, record]));
}
