import type { Overlaps, StatusInput } from "../../contract/prescription.ts";
import { medicationNameKey } from "../../domain/stopping.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import {
  findPrescription,
  listPrescriptions,
  type MedicationRow,
  type PrescriptionRow,
} from "../repositories/prescriptions.ts";
import { insertStatusChange } from "../repositories/status.ts";
import { findTracking, type Tracking } from "../repositories/stock.ts";
import { accessResolver, canManage, canView, MANAGED_ITEMS, resolveAccess } from "./access.ts";
import { requireMedication, requireMedications } from "./prescriptions.ts";
import { auditShared } from "./sessions.ts";
import { deductPending, settleMedication, skipPausedDoses, type UserClock } from "./stock.ts";

/** 今飲んでいる薬か。残量を数えていない薬と、飲み終わった薬は、もう減らないので含めない。 */
const isTaking = (tracking: Tracking | undefined): tracking is Tracking =>
  tracking !== undefined && tracking.amount > 0 && !tracking.stopped;

/**
 * 切り替え先に選べる記録か。同じ人の手帳の、ほかの記録に限る。
 * 許可のない記録は、存在しないものと区別させない。
 */
function assertUsableTarget(db: Executor, viewerId: number, prescriptionId: number, target: number): void {
  const ownerId = findPrescription(db, prescriptionId)!.prescription.userId;
  const row = target === prescriptionId ? undefined : findPrescription(db, target);
  if (row?.prescription.userId !== ownerId || !canView(resolveAccess(db, viewerId, row), "content")) {
    throw new AppError("invalid_request");
  }
}

/** 薬 1 つの服用をやめる。やめる前の回は、今まで反映しておく。 */
function stop(
  db: Executor,
  clock: UserClock,
  medication: MedicationRow,
  { reason, switchedTo }: Extract<StatusInput, { status: "stopped" }>,
  together: boolean,
  now: Date,
): void {
  settleMedication(db, clock, medication, now);
  // 早く「飲んだ」を押した分は、もう飲んでいる。止めると予定の時刻に減らないので、ここで減らす。
  deductPending(db, medication.id, findTracking(db, [medication.id]).get(medication.id)!, now);
  insertStatusChange(db, {
    medicationId: medication.id,
    status: "stopped",
    reason,
    switchedTo,
    together,
    createdAt: now,
  });
}

/** 薬 1 つの服用を再開する。やめていた間の回は減らさない（R-17a）。 */
function resume(db: Executor, medicationId: number, together: boolean, now: Date): void {
  skipPausedDoses(db, [medicationId], now);
  insertStatusChange(db, { medicationId, status: "resumed", together, createdAt: now });
}

/**
 * 薬 1 つの服用をやめるか、再開する（R-17、R-17a）。すでにその状態なら、何もしない。
 * @throws {AppError} `not_found`、`forbidden`。飲んでいない薬をやめるか、切り替え先を選べなければ `invalid_request`
 */
export function setMedicationStatus(viewerId: number, medicationId: number, input: StatusInput): void {
  getDatabase().transaction(
    (tx) => {
      const { medication, clock, ownerId } = requireMedication(tx, viewerId, medicationId, MANAGED_ITEMS);
      const tracking = findTracking(tx, [medicationId]).get(medicationId);
      const now = new Date();
      if (input.status === "taking") {
        if (!tracking?.stopped) return;
        resume(tx, medicationId, false, now);
        auditShared(tx, "shared_record_changed", viewerId, ownerId);
        return;
      }
      if (input.switchedTo !== null) assertUsableTarget(tx, viewerId, medication.prescriptionId, input.switchedTo);
      if (tracking?.stopped) return;
      if (!isTaking(tracking)) throw new AppError("invalid_request");
      stop(tx, clock, medication, input, false, now);
      auditShared(tx, "shared_record_changed", viewerId, ownerId);
    },
    { behavior: "immediate" },
  );
}

/**
 * 処方の薬の服用を、まとめてやめるか、再開する（R-17、R-17a）。
 * やめるのは飲んでいる薬だけ、再開するのは、まとめてやめた薬だけとする。どちらもなければ、何もしない。
 * @throws {AppError} `not_found`、`forbidden`。切り替え先を選べなければ `invalid_request`
 */
export function setPrescriptionStatus(viewerId: number, id: number, input: StatusInput): void {
  getDatabase().transaction(
    (tx) => {
      const { medications, clock, ownerId } = requireMedications(tx, viewerId, id, MANAGED_ITEMS);
      const trackings = findTracking(
        tx,
        medications.map(({ id }) => id),
      );
      const now = new Date();
      if (input.status === "stopped" && input.switchedTo !== null) {
        assertUsableTarget(tx, viewerId, id, input.switchedTo);
      }
      auditShared(tx, "shared_record_changed", viewerId, ownerId);
      for (const medication of medications) {
        const tracking = trackings.get(medication.id);
        if (input.status === "taking") {
          // 先に 1 つだけやめていた薬は、別の理由があるので、中止のままにする。
          if (tracking?.stopped?.together) resume(tx, medication.id, true, now);
        } else if (isTaking(tracking)) {
          stop(tx, clock, medication, input, true, now);
        }
      }
    },
    { behavior: "immediate" },
  );
}

/**
 * 記録の薬と同じ名前で、ほかの記録で今も飲んでいる薬を返す（R-17c）。残量は記録ごとに減るので、そのままだと両方から減る。
 * まだ飲み始めていない薬（未購入など）では探さない。前の薬をやめると、飲む薬がなくなるためである。
 * @throws {AppError} `not_found`、`forbidden`
 */
export function listOverlaps(viewerId: number, id: number): Overlaps {
  const db = getDatabase();
  requireMedications(db, viewerId, id, MANAGED_ITEMS);
  const { userId } = findPrescription(db, id)!.prescription;
  // やめるかを聞くために使うので、やめる権限のある記録だけを返す。
  const accessOf = accessResolver(db, viewerId);
  const rows = listPrescriptions(db, userId).filter((row) => canManage(accessOf(row)));
  const trackings = findTracking(
    db,
    rows.flatMap(({ medications }) => medications.map(({ id }) => id)),
  );
  const takenOf = ({ medications }: PrescriptionRow) => medications.filter(({ id }) => isTaking(trackings.get(id)));
  const own = rows.filter(({ prescription }) => prescription.id === id).flatMap(takenOf);
  const names = new Set(own.map(({ name }) => medicationNameKey(name)));
  return {
    medications: rows
      .filter(({ prescription }) => prescription.id !== id)
      .flatMap((row) =>
        takenOf(row)
          .filter(({ name }) => names.has(medicationNameKey(name)))
          .map((medication) => ({
            id: medication.id,
            name: medication.name,
            prescriptionId: row.prescription.id,
            recordedOn: row.recordedOn,
            hospital: row.hospital,
          })),
      ),
  };
}
