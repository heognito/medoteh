import type { FixedTimeZoneInput } from "../../contract/prescription.ts";
import { automaticDailyAmount, isSameClock, LOOKAHEAD_DAYS } from "../../domain/schedule.ts";
import { parseAmount } from "../../domain/amount.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { updateMedication } from "../repositories/prescriptions.ts";
import {
  findLastDoseAt,
  findTracking,
  listTrackedMedications,
  saveDoseEvent,
  updateHold,
} from "../repositories/stock.ts";
import { MANAGED_ITEMS } from "./access.ts";
import { requireMedication } from "./prescriptions.ts";
import { auditShared } from "./sessions.ts";
import {
  clockOf,
  isMoved,
  planAfter,
  planBetween,
  settleMedication,
  sumOf,
  zoneOf,
  type Medication,
  type UserClock,
} from "./stock.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 飲む時刻が変わった後の最初の回が、前の回からいつもの間隔の半分もたっていなければ、自動で減らすのを止める（ADR-0015）。
 * いつもの間隔は、最初の回と、変わった後の予定でその 1 つ前に当たる回との間とする。
 * 変える前に、今までの服薬を反映しておく。
 * @param clock 変わった後の設定
 */
function holdCloseDose(db: Executor, clock: UserClock, medication: Medication, now: Date): void {
  const tracking = findTracking(db, [medication.id]).get(medication.id);
  if (!tracking || tracking.stopped || automaticDailyAmount(medication.dosage) === null) return;
  const { schedule, amount, pending } = tracking;
  // 続けて移ったときは、前の場所の時刻で止めたこれからの回を捨てて、選び直す。
  const outdated = tracking.recent.filter(({ hold, scheduledAt }) => hold && scheduledAt > now);
  updateHold(
    db,
    outdated.map(({ id }) => id),
    null,
  );
  if (!clock.confirmCloseDoses || amount <= sumOf(pending)) return;

  const recent = tracking.recent.filter((event) => !outdated.includes(event));
  const timeZone = zoneOf(clock, medication);
  const from = new Date(Math.max(schedule.settledUntil.getTime(), now.getTime()));
  const upcoming = planAfter(clock, medication, schedule.anchorDay, from).filter(
    (dose) => !isMoved(dose, timeZone, recent),
  );
  const first = upcoming[0]?.at.getTime();
  const previousAt = findLastDoseAt(db, medication.id);
  if (first === undefined || !previousAt) return;
  const lookback = new Date(first - LOOKAHEAD_DAYS * DAY_MS);
  const usual = planBetween(clock, medication, schedule.anchorDay, lookback, new Date(first - 1)).at(-1);
  if (!usual || 2 * (first - previousAt.getTime()) >= first - usual.at.getTime()) return;
  for (const dose of upcoming) {
    // 2 つの回が、同じ時刻に重なることがある。
    if (dose.at.getTime() !== first) break;
    saveDoseEvent(db, {
      scheduleId: schedule.id,
      scheduledAt: dose.at,
      day: dose.day,
      doseKey: dose.key,
      timeZone,
      amount: parseAmount(dose.amount!),
      hold: "waiting",
      previousAt,
    });
  }
}

/** 利用者が時差のある場所へ移った後で、近すぎる回を薬ごとに止める。「元の場所の時刻のまま」の薬では、時刻が変わらない。 */
export function holdCloseDoses(db: Executor, userId: number, now: Date): void {
  const clock = clockOf(db, userId);
  for (const medication of listTrackedMedications(db, userId)) {
    if (medication.fixedTimeZone === null) holdCloseDose(db, clock, medication, now);
  }
}

/**
 * 薬を、元の場所の時刻のまま飲むか、今いる場所の時刻で飲むかを変える（R-52d、ADR-0015）。
 * @throws {AppError} `not_found`、`forbidden`
 */
export function fixTimeZone(viewerId: number, medicationId: number, { timeZone }: FixedTimeZoneInput): void {
  getDatabase().transaction(
    (tx) => {
      const { medication, clock, ownerId } = requireMedication(tx, viewerId, medicationId, MANAGED_ITEMS);
      if (medication.fixedTimeZone === timeZone) return;
      auditShared(tx, "shared_record_changed", viewerId, ownerId);
      const now = new Date();
      // 過ぎた回が、変えた後の時刻で計算されないようにする。
      settleMedication(tx, clock, medication, now);
      updateMedication(tx, medicationId, { fixedTimeZone: timeZone });
      const changed = { ...medication, fixedTimeZone: timeZone };
      // 時計が同じなら、飲む時刻は変わらない。
      if (!isSameClock(zoneOf(clock, medication), zoneOf(clock, changed), now)) holdCloseDose(tx, clock, changed, now);
    },
    { behavior: "immediate" },
  );
}
