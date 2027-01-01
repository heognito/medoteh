import type { Choices, Prescription, PrescriptionInput, StockInput, Trash } from "../../contract/prescription.ts";
import { calculateTotal, formatAmount, parseAmount } from "../../domain/amount.ts";
import { resolveDose } from "../../domain/dosage.ts";
import { SHARE_ITEMS } from "../../domain/sharing.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import * as repository from "../repositories/prescriptions.ts";
import type { Stopped } from "../repositories/status.ts";
import { findTracking } from "../repositories/stock.ts";
import type { RequestOrigin } from "../request-origin.ts";
import {
  accessResolver,
  accessToNew,
  presentEditable,
  canEdit,
  canManage,
  canView,
  canViewOriginal,
  MANAGED_ITEMS,
  ownsTrashed,
  resolveAccess,
  type Access,
  type AccessItem,
} from "./access.ts";
import { assertUsableDosage, presentDosage } from "./dosages.ts";
import { RETENTION_MS } from "./purge.ts";
import { audit, auditShared } from "./sessions.ts";
import { requireReceived } from "./shares.ts";
import {
  clockOf,
  followCorrection,
  presentStock,
  settleMedication,
  skipPausedDoses,
  startTracking,
  stopTracking,
} from "./stock.ts";
import { ensureUnit } from "./units.ts";

const parseOptional = (text: string | null) => (text === null ? null : parseAmount(text));
const formatOptional = (scaled: number | null) => (scaled === null ? null : formatAmount(scaled));

/** 入力された額だけを足す。すべて未入力なら、0 円と誤解させないよう null を返す。 */
function sumYen(values: readonly (number | null)[]): number | null {
  const entered = values.filter((value) => value !== null);
  return entered.length === 0 ? null : entered.reduce((sum, value) => sum + value, 0);
}

/** 薬の総量。直接決めた値があれば、計算より優先する。分からなければ `null`。 */
const totalOf = (medication: Pick<repository.MedicationRow, "dosageForm" | "doseAmount" | "days" | "totalOverride">) =>
  medication.totalOverride ?? calculateTotal(medication.dosageForm, medication.doseAmount, medication.days);

/** 保存した行を応答の形に直す。記録ごとに問い合わせないよう、残量はまとめて読む。 */
function presentAll(
  db: Executor,
  viewerId: number,
  rows: readonly { row: repository.PrescriptionRow; access: Access }[],
) {
  const now = new Date();
  const trackings = findTracking(
    db,
    rows.flatMap(({ row }) => row.medications.map(({ id }) => id)),
  );
  const clocks = new Map(
    [...new Set(rows.map(({ row }) => row.prescription.userId))].map((userId) => [userId, clockOf(db, userId)]),
  );
  return rows.map(({ row, access }) => {
    const clock = clocks.get(row.prescription.userId)!;
    return present(viewerId, row, access, (medication) => {
      const tracking = trackings.get(medication.id);
      return {
        stock: presentStock(db, clock, medication, tracking, access, now),
        ...(canView(access, "schedule") && {
          stopped: presentStopped(db, viewerId, tracking?.stopped),
          fixedTimeZone: medication.fixedTimeZone,
        }),
      };
    });
  });
}

/** 服用をやめた記録を応答の形に直す。切り替え先は別の記録なので、その記録の権限を通してから見せる。 */
function presentStopped(
  db: Executor,
  viewerId: number,
  stopped: Stopped | null | undefined,
): Prescription["medications"][number]["stopped"] {
  if (!stopped) return null;
  const target = stopped.switchedTo === null ? undefined : repository.findPrescription(db, stopped.switchedTo);
  const visible = target && canView(resolveAccess(db, viewerId, target), "content");
  return {
    at: stopped.at.toISOString(),
    reason: stopped.reason,
    switchedTo: visible
      ? {
          id: target.prescription.id,
          recordedOn: target.recordedOn,
          medications: target.medications.map(({ name }) => name),
        }
      : null,
    together: stopped.together,
  };
}

/** 1 件だけを応答の形に直す。 */
const presentOne = (
  db: Executor,
  viewerId: number,
  visible: { row: repository.PrescriptionRow; access: Access },
): Prescription => presentAll(db, viewerId, [visible])[0]!;

/** 保存した行を応答の形に直す。許可のない項目は、値を消すのではなく項目ごと含めない。 */
function present(
  viewerId: number,
  row: repository.PrescriptionRow,
  access: Access,
  stateOf: (
    medication: repository.MedicationRow,
  ) => Pick<Prescription["medications"][number], "stock" | "stopped" | "fixedTimeZone">,
): Prescription {
  const { prescription } = row;
  const showsPayments = canView(access, "payments");
  const { hospitalPaidYen: hospitalYen, pharmacyPaidYen: pharmacyYen } = prescription;
  return {
    id: prescription.id,
    owner: prescription.userId === viewerId ? null : prescription.userId,
    can: { ...presentEditable(access), delete: access.deletable },
    kind: prescription.kind,
    visitedOn: prescription.visitedOn,
    dispensedOn: prescription.dispensedOn,
    recordedOn: row.recordedOn,
    hospital: row.hospital,
    pharmacy: row.pharmacy,
    medications: row.medications.map((medication) => ({
      id: medication.id,
      kind: medication.kind,
      name: medication.name,
      dosageForm: medication.dosageForm,
      doseAmount: formatOptional(medication.doseAmount),
      unit: medication.unit,
      dosage: medication.dosage && presentDosage(medication.dosage, row.ownTimings),
      usage: medication.usage,
      days: medication.days,
      totalOverride: formatOptional(medication.totalOverride),
      totalAmount: formatOptional(totalOf(medication)),
      ...stateOf(medication),
      added: medication.source === "added",
      acquired: medication.acquiredAt !== null,
      shop: medication.shop,
      purchasedOn: medication.purchasedOn,
      // 薬の中にあっても金額なので、「処方の内容」だけの権限では見せない。
      ...(showsPayments && { paidYen: medication.paidYen }),
    })),
    ...(canView(access, "conditions") && { conditions: row.conditions }),
    ...(showsPayments && {
      payments: {
        hospitalYen,
        pharmacyYen,
        // 合計は保存せず、計算で出す（R-02）。
        totalYen: sumYen([hospitalYen, pharmacyYen, ...row.medications.map(({ paidYen }) => paidYen)]),
      },
    }),
    ...(canView(access, "note") && { note: prescription.note }),
    ...(canViewOriginal(viewerId, prescription) && { hasOriginal: row.originalCodec !== null }),
  };
}

/**
 * 閲覧できる処方を、権限と一緒に取り出す。
 * @throws {AppError} `not_found`。許可がないことを、存在しないことと区別させない。
 */
function requireVisible(db: Executor, viewerId: number, id: number) {
  const row = repository.findPrescription(db, id);
  const access = row && resolveAccess(db, viewerId, row);
  if (!row || !access || !canView(access, "content")) throw new AppError("not_found");
  return { row, access };
}

/** 病院か薬局の ID を返す。名前が未入力なら null。 */
const institutionId = (db: Executor, ownerId: number, kind: "hospital" | "pharmacy", name: string | null) =>
  name === null ? null : repository.ensureInstitution(db, ownerId, kind, name);

/**
 * 入力のうち、処方の行に入る値を作る。病院と薬局は、なければ作る。
 * @param current 直す前の値。入力で省略された項目には、これを残す
 */
function toPrescriptionValues(
  db: Executor,
  ownerId: number,
  input: PrescriptionInput,
  current: Pick<PrescriptionValues, "hospitalPaidYen" | "pharmacyPaidYen" | "note">,
): PrescriptionValues {
  const visit = input.kind === "visit";
  const { hospitalPaidYen = current.hospitalPaidYen, pharmacyPaidYen = current.pharmacyPaidYen } = input;
  return {
    kind: input.kind,
    visitedOn: input.visitedOn,
    dispensedOn: input.dispensedOn,
    hospitalId: institutionId(db, ownerId, "hospital", input.hospital),
    pharmacyId: institutionId(db, ownerId, "pharmacy", input.pharmacy),
    // 自己購入では、金額を薬ごとに持つ。
    hospitalPaidYen: visit ? hospitalPaidYen : null,
    pharmacyPaidYen: visit ? pharmacyPaidYen : null,
    note: input.note ?? current.note,
  };
}

/** 新しい記録で、省略された項目に入れる値。 */
const EMPTY = { hospitalPaidYen: null, pharmacyPaidYen: null, note: "" } as const;

/**
 * 編集の権限がない項目を、入力で変えようとしていないことを確かめる。
 * 黙って捨てると、保存できたと思わせてしまうので、断る。
 * @param current 直す前の記録。新しい記録では省略する
 * @throws {AppError} `forbidden`
 */
function assertEditable(access: Access, input: PrescriptionInput, current?: repository.PrescriptionRow): void {
  const medications = input.medications.map((medication) => ({
    medication,
    before: current?.medications.find(({ id }) => id === medication.id),
  }));
  const touches: Record<Exclude<AccessItem, "schedule" | "stock">, boolean> = {
    content: true,
    conditions: input.conditions !== undefined,
    payments:
      input.hospitalPaidYen !== undefined ||
      input.pharmacyPaidYen !== undefined ||
      // 種類を変えると、合わなくなった金額が消える。
      (current !== undefined && input.kind !== current.prescription.kind) ||
      medications.some(
        ({ medication, before }) =>
          medication.paidYen !== undefined || (before !== undefined && before.kind !== medication.kind),
      ),
    note: input.note !== undefined,
  };
  const items = SHARE_ITEMS.filter((item) => item !== "schedule" && item !== "stock" && touches[item]);
  // 購入したことにすると残量を数え始めるので、内容を直す権限だけでは変えさせない（R-05）。
  const acquires = medications.some(
    ({ medication, before }) =>
      medication.tracking !== null || medication.acquired !== ((before?.acquiredAt ?? null) !== null),
  );
  if (!canEdit(access, ...items) || (acquires && !canManage(access))) throw new AppError("forbidden");
}

/** 2 つの権限が、どの項目でも同じか。 */
const isSameAccess = (a: Access, b: Access) =>
  a.deletable === b.deletable && SHARE_ITEMS.every((item) => a[item] === b[item]);

/** {@link toPrescriptionValues} が作る値の型。 */
interface PrescriptionValues {
  kind: PrescriptionInput["kind"];
  visitedOn: string | null;
  dispensedOn: string | null;
  hospitalId: number | null;
  pharmacyId: number | null;
  hospitalPaidYen: number | null;
  pharmacyPaidYen: number | null;
  note: string;
}

/**
 * 購入済になった薬の残量を、総量から数え始める（R-05）。総量が分からなければ何もしない。
 * @param tracking 数え方。`null` なら数えない
 */
function startCounting(
  db: Executor,
  clock: ReturnType<typeof clockOf>,
  medication: Parameters<typeof totalOf>[0] & Pick<repository.MedicationRow, "id" | "dosage" | "fixedTimeZone">,
  tracking: PrescriptionInput["medications"][number]["tracking"],
  now: Date,
): void {
  const total = totalOf(medication);
  if (total === null || tracking === null) return;
  startTracking(
    db,
    clock,
    medication,
    total,
    tracking.firstDoseAt === null ? null : new Date(tracking.firstDoseAt),
    now,
  );
}

/** 薬と病気・症状を、入力のとおりに保存する。 */
function saveChildren(
  db: Executor,
  ownerId: number,
  prescriptionId: number,
  input: PrescriptionInput,
  existing: readonly repository.MedicationRow[],
  source: "manual" | "added",
): void {
  const now = new Date();
  const clock = clockOf(db, ownerId);
  const remaining = new Map(existing.map((medication) => [medication.id, medication]));
  input.medications.forEach((medication, position) => {
    assertUsableDosage(db, ownerId, medication.dosage);
    const values = {
      position,
      kind: medication.kind,
      name: medication.name,
      dosageForm: medication.dosageForm,
      doseAmount: resolveDose(medication.dosageForm, medication.dosage, parseOptional(medication.doseAmount)),
      unitId: ensureUnit(db, ownerId, medication.unit),
      dosage: medication.dosage,
      usage: medication.usage,
      days: medication.days,
      totalOverride: parseOptional(medication.totalOverride),
      // 市販薬は薬局でも買うので、店と薬局の候補を分けない。
      shopId: institutionId(db, ownerId, "pharmacy", medication.shop),
      purchasedOn: medication.purchasedOn,
    };
    /** 入力で省略されたら、今の値を残す。処方薬には、薬ごとの金額がない。 */
    const paidYen = (current: number | null) =>
      medication.kind === "otc" ? (medication.paidYen === undefined ? current : medication.paidYen) : null;
    if (medication.id === null) {
      const acquiredAt = medication.acquired ? now : null;
      const id = repository.insertMedication(db, {
        ...values,
        paidYen: paidYen(null),
        prescriptionId,
        source,
        acquiredAt,
      });
      if (medication.acquired)
        startCounting(db, clock, { ...values, id, fixedTimeZone: null }, medication.tracking, now);
      return;
    }
    const current = remaining.get(medication.id);
    // 別の処方の薬や、同じ薬が 2 度書かれた入力を受け付けない。
    if (!current) throw new AppError("invalid_request");
    remaining.delete(medication.id);
    const { id, fixedTimeZone } = current;
    // 購入した時点は残量の始まりになるので、購入済みのまま直したときは変えない。
    const acquiredAt = medication.acquired ? (current.acquiredAt ?? now) : null;
    // 過ぎた回が、直した後の用法で計算されないようにする。
    settleMedication(db, clock, current, now);
    repository.updateMedication(db, medication.id, { ...values, paidYen: paidYen(current.paidYen), acquiredAt });
    if (!medication.acquired) stopTracking(db, clock, current, now);
    else if (current.acquiredAt === null) {
      startCounting(db, clock, { ...values, id, fixedTimeZone }, medication.tracking, now);
    } else {
      const before = { dosage: current.dosage, total: totalOf(current) };
      followCorrection(
        db,
        clock,
        { id, fixedTimeZone },
        before,
        { dosage: values.dosage, total: totalOf(values) },
        now,
      );
    }
  });
  // 薬を消すと、残量の履歴も失われる。飲まなくなった薬は、消さずに「中止」にする（R-17）。
  if (remaining.size > 0) throw new AppError("medication_missing");
  if (input.conditions) {
    repository.replaceConditions(
      db,
      prescriptionId,
      input.conditions.map((name) => repository.ensureCondition(db, ownerId, name)),
    );
  }
}

/**
 * 手帳の記録のうち、見られるものを新しい順に返す。
 * @param ownerId 手帳の持ち主。省略すると自分の手帳
 * @throws {AppError} 今見られる共有がなければ `not_found`
 */
export function listPrescriptions(viewerId: number, ownerId = viewerId): Prescription[] {
  const db = getDatabase();
  if (ownerId !== viewerId) requireReceived(db, viewerId, ownerId);
  const accessOf = accessResolver(db, viewerId);
  const visible = repository
    .listPrescriptions(db, ownerId)
    .map((row) => ({ row, access: accessOf(row) }))
    .filter(({ access }) => canView(access, "content"));
  return presentAll(db, viewerId, visible);
}

/**
 * 処方を 1 件返す。
 * @throws {AppError} `not_found`
 */
export function getPrescription(viewerId: number, id: number): Prescription {
  const db = getDatabase();
  return presentOne(db, viewerId, requireVisible(db, viewerId, id));
}

/**
 * 手帳に処方を足す。呼び出し側のトランザクションの中で使う。
 * @param ownerId 手帳の持ち主。省略すると自分の手帳
 * @throws {AppError} 薬に ID が付いていれば `invalid_request`。ほかの人の手帳で、書けない項目があれば `forbidden`
 */
export function addPrescription(
  tx: Executor,
  viewerId: number,
  input: PrescriptionInput,
  ownerId = viewerId,
): Prescription {
  const now = new Date();
  const id = repository.insertPrescription(tx, {
    ...toPrescriptionValues(tx, ownerId, input, EMPTY),
    userId: ownerId,
    createdAt: now,
    updatedAt: now,
  });
  assertEditable(requireVisible(tx, viewerId, id).access, input);
  saveChildren(tx, ownerId, id, input, [], "manual");
  auditShared(tx, "shared_record_added", viewerId, ownerId);
  return presentOne(tx, viewerId, requireVisible(tx, viewerId, id));
}

/**
 * 手帳に処方を登録する。
 * @param ownerId 手帳の持ち主。省略すると自分の手帳
 * @throws {AppError} 薬に ID が付いていれば `invalid_request`、今見られる共有がなければ `not_found`、
 *   記録を足せない共有なら `forbidden`
 */
export function createPrescription(viewerId: number, input: PrescriptionInput, ownerId = viewerId): Prescription {
  return getDatabase().transaction(
    (tx) => {
      if (ownerId !== viewerId) {
        if (!accessToNew(requireReceived(tx, viewerId, ownerId))) throw new AppError("forbidden");
      }
      return addPrescription(tx, viewerId, input, ownerId);
    },
    { behavior: "immediate" },
  );
}

/**
 * 処方を直す。薬を足すこともできる（R-17b）。
 *
 * 共有の相手が直すと、日付や病名の変更で、その人に見える範囲も変わることがある。狭くなれば記録を見失い、
 * 広くなれば許可していない項目まで見えるので、どちらも断る（S-36）。
 * @throws {AppError} `not_found`、`forbidden`、`invalid_request`。登録済みの薬が入力になければ `medication_missing`、
 *   直した人の権限が変わるなら `share_scope_changed`
 */
export function updatePrescription(viewerId: number, id: number, input: PrescriptionInput): Prescription {
  return getDatabase().transaction(
    (tx) => {
      const { row, access } = requireVisible(tx, viewerId, id);
      assertEditable(access, input, row);
      const ownerId = row.prescription.userId;
      const values = toPrescriptionValues(tx, ownerId, input, row.prescription);
      repository.updatePrescription(tx, id, { ...values, updatedAt: new Date() });
      saveChildren(tx, ownerId, id, input, row.medications, "added");
      const saved = repository.findPrescription(tx, id)!;
      if (!isSameAccess(access, resolveAccess(tx, viewerId, saved))) throw new AppError("share_scope_changed");
      auditShared(tx, "shared_record_changed", viewerId, ownerId);
      return presentOne(tx, viewerId, { row: saved, access });
    },
    { behavior: "immediate" },
  );
}

/**
 * 薬を、指定した項目のすべてを編集できることを確かめて取り出す。
 * @param items 操作に要る項目。ほかの項目に裏で及ぶ影響（飲んだ分だけ残量が減るなど）は、権限を問わない
 * @throws {AppError} `not_found`、`forbidden`
 */
export function requireMedication(db: Executor, viewerId: number, medicationId: number, items: readonly AccessItem[]) {
  const prescriptionId = repository.findPrescriptionIdOfMedication(db, medicationId);
  if (prescriptionId === undefined) throw new AppError("not_found");
  const { medications, ...rest } = requireMedications(db, viewerId, prescriptionId, items);
  return { medication: medications.find(({ id }) => id === medicationId)!, ...rest };
}

/**
 * 処方のすべての薬を、指定した項目のすべてを編集できることを確かめて取り出す。
 * @throws {AppError} `not_found`、`forbidden`
 */
export function requireMedications(db: Executor, viewerId: number, id: number, items: readonly AccessItem[]) {
  const { row, access } = requireVisible(db, viewerId, id);
  if (!canEdit(access, ...items)) throw new AppError("forbidden");
  const ownerId = row.prescription.userId;
  return { medications: row.medications, clock: clockOf(db, ownerId), ownerId };
}

/**
 * 薬の「未購入」と「購入済」を切り替え、残量を数え始めるか、0 にする（R-05、R-15a）。
 * @throws {AppError} `not_found`、`forbidden`
 */
export function setAcquired(viewerId: number, medicationId: number, acquired: boolean): void {
  getDatabase().transaction(
    (tx) => {
      const { medication, clock, ownerId } = requireMedication(tx, viewerId, medicationId, MANAGED_ITEMS);
      // 同じ状態を 2 度送られても、購入した時点を変えない。
      if ((medication.acquiredAt !== null) === acquired) return;
      auditShared(tx, "shared_record_changed", viewerId, ownerId);
      const now = new Date();
      repository.updateMedication(tx, medicationId, { acquiredAt: acquired ? now : null });
      if (acquired) startCounting(tx, clock, medication, { firstDoseAt: null }, now);
      else {
        settleMedication(tx, clock, medication, now);
        stopTracking(tx, clock, medication, now);
      }
    },
    { behavior: "immediate" },
  );
}

/**
 * 今の残量から数え始めるか、数え直す（R-10）。
 * @throws {AppError} `not_found`、`forbidden`。未購入の薬、遠すぎる時点、やめた薬の次の回なら `invalid_request`
 */
export function setStock(viewerId: number, medicationId: number, { amount, firstDoseAt }: StockInput): void {
  getDatabase().transaction(
    (tx) => {
      const { medication, clock, ownerId } = requireMedication(
        tx,
        viewerId,
        medicationId,
        // 次に飲む回を選ぶと、残量だけでなく予定も変わる。
        firstDoseAt === null ? ["stock"] : ["stock", "schedule"],
      );
      if (medication.acquiredAt === null) throw new AppError("invalid_request");
      const now = new Date();
      // やめた薬には次の回がない。残量だけを直せる。
      if (firstDoseAt !== null && findTracking(tx, [medicationId]).get(medicationId)?.stopped) {
        throw new AppError("invalid_request");
      }
      auditShared(tx, "shared_record_changed", viewerId, ownerId);
      settleMedication(tx, clock, medication, now);
      const first = firstDoseAt === null ? null : new Date(firstDoseAt);
      startTracking(tx, clock, medication, parseAmount(amount), first, now);
    },
    { behavior: "immediate" },
  );
}

/**
 * 記録をごみ箱に入れる（R-45）。
 * @throws {AppError} `not_found`、`forbidden`
 */
export function trashPrescription(viewerId: number, id: number, origin: RequestOrigin): void {
  getDatabase().transaction(
    (tx) => {
      const { row, access } = requireVisible(tx, viewerId, id);
      if (!access.deletable) throw new AppError("forbidden");
      const now = new Date();
      const clock = clockOf(tx, row.prescription.userId);
      for (const medication of row.medications) settleMedication(tx, clock, medication, now);
      repository.updatePrescription(tx, id, { deletedAt: now });
      // 履歴には、薬の名前や病名を残さない。
      const ownerId = row.prescription.userId;
      if (viewerId === ownerId) audit(tx, "record_deleted", viewerId, ownerId, origin);
      else auditShared(tx, "shared_record_deleted", viewerId, ownerId);
    },
    { behavior: "immediate" },
  );
}

/** 自分のごみ箱の記録を返す。 */
export function listTrash(viewerId: number): Trash {
  const rows = repository.listTrashed(getDatabase(), viewerId);
  return {
    records: rows
      .filter((row) => ownsTrashed(viewerId, row.prescription))
      .map(({ prescription, recordedOn, hospital, medications }) => ({
        id: prescription.id,
        kind: prescription.kind,
        recordedOn,
        hospital,
        medications: medications.map(({ name }) => name),
        purgeAt: new Date(prescription.deletedAt!.getTime() + RETENTION_MS).toISOString(),
      })),
  };
}

/**
 * ごみ箱の記録を取り出す。
 * @throws {AppError} `not_found`。他人のごみ箱にあることも、まだ消していないことも、区別して伝えない
 */
function requireTrashed(db: Executor, viewerId: number, id: number) {
  const prescription = repository.findPrescription(db, id)?.prescription;
  if (!prescription || !ownsTrashed(viewerId, prescription)) throw new AppError("not_found");
  return prescription;
}

/**
 * ごみ箱の記録を元に戻す。
 * @throws {AppError} `not_found`
 */
export function restorePrescription(viewerId: number, id: number, origin: RequestOrigin): void {
  getDatabase().transaction(
    (tx) => {
      const { userId } = requireTrashed(tx, viewerId, id);
      repository.updatePrescription(tx, id, { deletedAt: null });
      const { medications } = repository.findPrescription(tx, id)!;
      // ごみ箱にある間は予定から外れるので（R-45）、その間の分は減らさない。
      skipPausedDoses(
        tx,
        medications.map(({ id }) => id),
        new Date(),
      );
      audit(tx, "record_restored", viewerId, userId, origin);
    },
    { behavior: "immediate" },
  );
}

/**
 * ごみ箱の記録を、期限を待たずに完全に消す。元に戻せないので、呼び出し側は本人確認を求める。
 * @throws {AppError} `not_found`
 */
export function purgeTrashed(viewerId: number, id: number, origin: RequestOrigin): void {
  getDatabase().transaction(
    (tx) => {
      const prescription = requireTrashed(tx, viewerId, id);
      repository.purgePrescription(tx, prescription);
      audit(tx, "record_purged", viewerId, prescription.userId, origin);
    },
    { behavior: "immediate" },
  );
}

/**
 * 入力の候補を返す。
 * ほかの人の手帳では、その人の一覧ではなく、自分に見える記録に出てくる名前だけを返す。
 * @param ownerId 手帳の持ち主。省略すると自分の手帳
 * @throws {AppError} 今見られる共有がなければ `not_found`
 */
export function listChoices(viewerId: number, ownerId = viewerId): Choices {
  if (ownerId === viewerId) return repository.listChoices(getDatabase(), viewerId);
  const records = listPrescriptions(viewerId, ownerId);
  const unique = (names: readonly (string | null)[]) => [...new Set(names.filter((name) => name !== null))].sort();
  return {
    conditions: unique(records.flatMap(({ conditions = [] }) => conditions)),
    hospitals: unique(records.map(({ hospital }) => hospital)),
    pharmacies: unique(
      records.flatMap(({ pharmacy, medications }) => [pharmacy, ...medications.map(({ shop }) => shop)]),
    ),
  };
}
