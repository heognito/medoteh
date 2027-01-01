import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Choices } from "../../contract/prescription.ts";
import type { UnitCode, UnitIcon } from "../../domain/unit.ts";
import type { Executor } from "../db/client.ts";
import {
  codeSources,
  conditions,
  institutions,
  medications,
  ownTimings,
  prescriptionConditions,
  prescriptions,
  units,
} from "../db/schema.ts";
import { deleteStockOf } from "./stock.ts";
import type { OwnTimingRow } from "./timings.ts";

/** 薬と、その単位と、買った店の名前。 */
export type MedicationRow = typeof medications.$inferSelect & {
  /** 共通の単位ではコード、利用者が足した単位では名前だけがある。 */
  unit: { code: UnitCode | null; name: string | null; icon: UnitIcon };
  shop: string | null;
};

/** 処方と、表示に必要な関連の行。 */
export interface PrescriptionRow {
  readonly prescription: typeof prescriptions.$inferSelect;
  /** 記録の日付。{@link recordedOn} を参照。 */
  readonly recordedOn: string | null;
  readonly hospital: string | null;
  readonly pharmacy: string | null;
  /** 原文の規格。QR から登録した記録でなければ `null`。原文そのものは、ここでは読まない。 */
  readonly originalCodec: string | null;
  readonly conditions: string[];
  /** `conditions` と同じ順に並ぶ ID。共有の範囲に当てはまるかを調べるために使う。 */
  readonly conditionIds: number[];
  readonly medications: MedicationRow[];
  /** 持ち主が足した時刻。用法が使うものの名前を見せるために要る。 */
  readonly ownTimings: OwnTimingRow[];
}

/**
 * 記録の日付を求める式。受診では調剤日か受診日、自己購入では最も新しい購入日とする。
 * 受診で市販薬だけを別の日に買っても、記録の日付は変えない。
 */
const recordedOn = sql<string | null>`coalesce(
  ${prescriptions.dispensedOn},
  ${prescriptions.visitedOn},
  (select max(${medications.purchasedOn}) from ${medications} where ${medications.prescriptionId} = ${prescriptions.id})
)`;

/** 処方ごとの行に、病気・症状と薬を足す。処方の数だけ問い合わせないよう、まとめて読む。 */
function attachChildren(
  db: Executor,
  rows: Pick<PrescriptionRow, "prescription" | "recordedOn" | "hospital" | "pharmacy" | "originalCodec">[],
): PrescriptionRow[] {
  const ids = rows.map((row) => row.prescription.id);
  const conditionRows = db
    .select({ prescriptionId: prescriptionConditions.prescriptionId, id: conditions.id, name: conditions.name })
    .from(prescriptionConditions)
    .innerJoin(conditions, eq(conditions.id, prescriptionConditions.conditionId))
    .where(inArray(prescriptionConditions.prescriptionId, ids))
    .orderBy(asc(conditions.id))
    .all();
  const medicationRows = db
    .select({
      medication: medications,
      unit: { code: units.code, name: units.name, icon: units.icon },
      shop: institutions.name,
    })
    .from(medications)
    .innerJoin(units, eq(units.id, medications.unitId))
    .leftJoin(institutions, eq(institutions.id, medications.shopId))
    .where(inArray(medications.prescriptionId, ids))
    .orderBy(asc(medications.position))
    .all();
  const ownerIds = [...new Set(rows.map((row) => row.prescription.userId))];
  const timingRows = db.select().from(ownTimings).where(inArray(ownTimings.userId, ownerIds)).all();
  const conditionsById = Map.groupBy(conditionRows, (row) => row.prescriptionId);
  const medicationsById = Map.groupBy(medicationRows, (row) => row.medication.prescriptionId);
  return rows.map((row) => ({
    ...row,
    conditions: (conditionsById.get(row.prescription.id) ?? []).map(({ name }) => name),
    conditionIds: (conditionsById.get(row.prescription.id) ?? []).map(({ id }) => id),
    medications: (medicationsById.get(row.prescription.id) ?? []).map(({ medication, unit, shop }) => ({
      ...medication,
      unit,
      shop,
    })),
    ownTimings: timingRows.filter(({ userId }) => userId === row.prescription.userId),
  }));
}

/** 処方に病院と薬局の名前を付けて読む、共通の問い合わせ。 */
function selectPrescriptions(db: Executor) {
  const hospital = alias(institutions, "hospital");
  const pharmacy = alias(institutions, "pharmacy");
  return db
    .select({
      prescription: prescriptions,
      recordedOn,
      hospital: hospital.name,
      pharmacy: pharmacy.name,
      originalCodec: codeSources.codec,
    })
    .from(prescriptions)
    .leftJoin(hospital, eq(hospital.id, prescriptions.hospitalId))
    .leftJoin(pharmacy, eq(pharmacy.id, prescriptions.pharmacyId))
    .leftJoin(codeSources, eq(codeSources.prescriptionId, prescriptions.id))
    .$dynamic();
}

/**
 * 利用者の処方を、新しい順に返す。ごみ箱の記録は含めない。
 * 日付のない記録（自己購入の、まだ買っていない薬）は、これから買うものなので先頭に置く。
 * 権限は調べない。呼び出し側が必ず `services/access.ts` を通す。
 */
export function listPrescriptions(db: Executor, userId: number): PrescriptionRow[] {
  const rows = selectPrescriptions(db)
    .where(and(eq(prescriptions.userId, userId), isNull(prescriptions.deletedAt)))
    .orderBy(sql`${recordedOn} is not null`, desc(recordedOn), desc(prescriptions.id))
    .all();
  return attachChildren(db, rows);
}

/** 利用者のごみ箱の記録を、後から消した順に返す。権限は調べない。 */
export function listTrashed(db: Executor, userId: number): PrescriptionRow[] {
  const rows = selectPrescriptions(db)
    .where(and(eq(prescriptions.userId, userId), isNotNull(prescriptions.deletedAt)))
    .orderBy(desc(prescriptions.deletedAt), desc(prescriptions.id))
    .all();
  return attachChildren(db, rows);
}

/** 指定した時点より前にごみ箱に入れた記録を返す。 */
export function listPurgeableRecords(db: Executor, before: Date): { id: number; userId: number }[] {
  return db
    .select({ id: prescriptions.id, userId: prescriptions.userId })
    .from(prescriptions)
    .where(lt(prescriptions.deletedAt, before))
    .all();
}

/**
 * 記録を完全に消す。元に戻せない。
 * 記録に関わる表を足したら、必ずここにも足す。漏れると、外部キー制約で失敗する。
 */
export function purgePrescription(db: Executor, { id, userId }: { id: number; userId: number }): void {
  db.delete(prescriptionConditions).where(eq(prescriptionConditions.prescriptionId, id)).run();
  db.delete(codeSources).where(eq(codeSources.prescriptionId, id)).run();
  deleteStockOf(db, [id]);
  db.delete(medications).where(eq(medications.prescriptionId, id)).run();
  db.delete(prescriptions).where(eq(prescriptions.id, id)).run();
  deleteUnusedNames(db, userId);
}

/**
 * どの記録からも使われていない、利用者の病名、病院、薬局を消す。
 * 残すと、完全に消したはずの病名が、DB と入力の候補に残ってしまう。
 * 単位は、利用者が自分の設定として足したものなので、記録と一緒には消さない。
 */
function deleteUnusedNames(db: Executor, userId: number): void {
  const one = { one: sql`1` };
  db.delete(conditions)
    .where(
      and(
        eq(conditions.userId, userId),
        notExists(
          db.select(one).from(prescriptionConditions).where(eq(prescriptionConditions.conditionId, conditions.id)),
        ),
      ),
    )
    .run();
  db.delete(institutions)
    .where(
      and(
        eq(institutions.userId, userId),
        notExists(
          db
            .select(one)
            .from(prescriptions)
            .where(or(eq(prescriptions.hospitalId, institutions.id), eq(prescriptions.pharmacyId, institutions.id))),
        ),
        notExists(db.select(one).from(medications).where(eq(medications.shopId, institutions.id))),
      ),
    )
    .run();
}

/** ID で探す。ごみ箱の記録も返す。権限は調べない。呼び出し側が必ず `services/access.ts` を通す。 */
export function findPrescription(db: Executor, id: number): PrescriptionRow | undefined {
  const row = selectPrescriptions(db).where(eq(prescriptions.id, id)).get();
  return row && attachChildren(db, [row])[0];
}

/** 薬が属する処方の ID を返す。 */
export function findPrescriptionIdOfMedication(db: Executor, medicationId: number): number | undefined {
  return db.select({ id: medications.prescriptionId }).from(medications).where(eq(medications.id, medicationId)).get()
    ?.id;
}

/** 処方を作り、ID を返す。 */
export function insertPrescription(db: Executor, values: typeof prescriptions.$inferInsert): number {
  return db.insert(prescriptions).values(values).returning({ id: prescriptions.id }).get().id;
}

/** 処方の、指定した列だけを変える。 */
export function updatePrescription(db: Executor, id: number, values: Partial<typeof prescriptions.$inferInsert>): void {
  db.update(prescriptions).set(values).where(eq(prescriptions.id, id)).run();
}

/** 薬を足し、ID を返す。 */
export function insertMedication(db: Executor, values: typeof medications.$inferInsert): number {
  return db.insert(medications).values(values).returning({ id: medications.id }).get().id;
}

/** 薬の、指定した列だけを変える。 */
export function updateMedication(db: Executor, id: number, values: Partial<typeof medications.$inferInsert>): void {
  db.update(medications).set(values).where(eq(medications.id, id)).run();
}

/** 処方に対応する病気・症状を、指定したものだけにする。 */
export function replaceConditions(db: Executor, prescriptionId: number, conditionIds: readonly number[]): void {
  db.delete(prescriptionConditions).where(eq(prescriptionConditions.prescriptionId, prescriptionId)).run();
  for (const conditionId of conditionIds) {
    db.insert(prescriptionConditions).values({ prescriptionId, conditionId }).onConflictDoNothing().run();
  }
}

/** 病気・症状の ID を返す。なければ作る。 */
export function ensureCondition(db: Executor, userId: number, name: string): number {
  db.insert(conditions).values({ userId, name }).onConflictDoNothing().run();
  return db
    .select({ id: conditions.id })
    .from(conditions)
    .where(and(eq(conditions.userId, userId), eq(conditions.name, name)))
    .get()!.id;
}

/** 病院か薬局の ID を返す。なければ作る。 */
export function ensureInstitution(db: Executor, userId: number, kind: "hospital" | "pharmacy", name: string): number {
  db.insert(institutions).values({ userId, kind, name }).onConflictDoNothing().run();
  return db
    .select({ id: institutions.id })
    .from(institutions)
    .where(and(eq(institutions.userId, userId), eq(institutions.kind, kind), eq(institutions.name, name)))
    .get()!.id;
}

/** 入力の候補になる名前を返す。ほかの利用者が作ったものは含めない。 */
export function listChoices(db: Executor, userId: number): Choices {
  const institutionNames = (kind: "hospital" | "pharmacy") =>
    db
      .select({ name: institutions.name })
      .from(institutions)
      .where(and(eq(institutions.userId, userId), eq(institutions.kind, kind)))
      .orderBy(asc(institutions.name))
      .all()
      .map(({ name }) => name);
  return {
    conditions: db
      .select({ name: conditions.name })
      .from(conditions)
      .where(eq(conditions.userId, userId))
      .orderBy(asc(conditions.name))
      .all()
      .map(({ name }) => name),
    hospitals: institutionNames("hospital"),
    pharmacies: institutionNames("pharmacy"),
  };
}
