import { and, eq, inArray, max } from "drizzle-orm";
import type { StopReason } from "../../domain/stopping.ts";
import type { Executor } from "../db/client.ts";
import { medicationStatusChanges } from "../db/schema.ts";

/** 服用をやめた記録。 */
export interface Stopped {
  readonly at: Date;
  readonly reason: StopReason;
  /** 切り替え先の記録の ID。 */
  readonly switchedTo: number | null;
  /** 処方の単位でやめたか。 */
  readonly together: boolean;
}

/** 薬ごとの、やめた記録を返す。やめていない薬と、再開した薬は、結果に含めない。 */
export function findStopped(db: Executor, medicationIds: readonly number[]): Map<number, Stopped> {
  const { id, medicationId, status, createdAt, reason, switchedTo, together } = medicationStatusChanges;
  const latest = db
    .select({ id: max(id) })
    .from(medicationStatusChanges)
    .where(inArray(medicationId, [...medicationIds]))
    .groupBy(medicationId);
  const rows = db
    .select({ medicationId, at: createdAt, reason, switchedTo, together })
    .from(medicationStatusChanges)
    .where(and(inArray(id, latest), eq(status, "stopped")))
    .all();
  // やめた行には、必ず理由がある（表の制約）。
  return new Map(rows.map(({ medicationId, reason, ...row }) => [medicationId, { ...row, reason: reason! }]));
}

/** やめたことか、再開したことを、履歴に足す。 */
export function insertStatusChange(db: Executor, values: typeof medicationStatusChanges.$inferInsert): void {
  db.insert(medicationStatusChanges).values(values).run();
}
