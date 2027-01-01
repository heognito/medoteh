import type { Today, TodayDose } from "../../contract/today.ts";
import { formatAmount } from "../../domain/amount.ts";
import { doseDay } from "../../domain/schedule.ts";
import { isAsNeeded } from "../../domain/dosage.ts";
import { SLOTS } from "../../domain/timing.ts";
import { getDatabase } from "../db/client.ts";
import { listPrescriptions, type MedicationRow, type PrescriptionRow } from "../repositories/prescriptions.ts";
import { AS_NEEDED_KEY, findLastTaken, findTracking, listDosesOfDay } from "../repositories/stock.ts";
import { findUser } from "../repositories/users.ts";
import { accessResolver, canEdit, canView, type Access } from "./access.ts";
import { presentDosage } from "./dosages.ts";
import { requireReceived } from "./shares.ts";
import { clockOf, dosesOfDay, manualStockOf, presentStock, takingOf } from "./stock.ts";

/** 応答に入れる、薬の項目を選ぶ。 */
const presentMedication = (
  { prescription }: PrescriptionRow,
  { id, name, unit, usage }: MedicationRow,
  access: Access,
) => ({
  id,
  manageable: canEdit(access, "schedule"),
  countable: canEdit(access, "stock"),
  prescriptionId: prescription.id,
  name,
  unit,
  usage,
});

/** 回の鍵を、画面で名前を付けられる形に直す。例: `slot:morning` */
function presentKey(key: string, { dosage }: MedicationRow, own: PrescriptionRow["ownTimings"]) {
  const slot = SLOTS.find((item) => key === `slot:${item}`) ?? null;
  const timing = own.find(({ id }) => key === `timing:${id}`);
  return {
    slot,
    // 飲んだ後で用法を直すと、前の食事との関係は分からない。今の用法のもので代える。
    relation: slot && dosage?.kind === "scheduled" ? dosage.mealRelation : null,
    timing: timing ? { name: timing.name, icon: timing.icon } : null,
  };
}

/** 頓服の 1 回の量。決めていなければ `null`。 */
function amountPerUse({ dosage, dosageForm, doseAmount }: MedicationRow): string | null {
  if (dosage?.kind === "as_needed") return dosage.amount;
  // 屯服の用量は 1 回量を表す。ほかの剤形の用量は、1 回量とは限らない。
  return dosageForm === "as_needed" && doseAmount !== null ? formatAmount(doseAmount) : null;
}

/**
 * 今日飲む薬を返す（R-19）。やめた薬は含めない。残量を数えていない薬は、もう飲んでいない昔の記録かもしれないので含めない。
 * 定期処理がまだ反映していない回も、予定から補って見せる。ここでは何も書き込まない。
 *
 * 日の区切りと飲む時刻は、いつも持ち主の設定で決める。答えを求める知らせは、答えられる人にだけ返す。
 * @param ownerId 手帳の持ち主。省略すると自分の手帳
 * @throws {AppError} 今見られる共有がなければ `not_found`
 */
export function getToday(viewerId: number, ownerId = viewerId): Today {
  const db = getDatabase();
  if (ownerId !== viewerId) requireReceived(db, viewerId, ownerId);
  const now = new Date();
  const clock = clockOf(db, ownerId);
  const day = doseDay(now, clock);
  const accessOf = accessResolver(db, viewerId);
  const visible = listPrescriptions(db, ownerId)
    .map((row) => ({ row, access: accessOf(row) }))
    .filter(({ access }) => canView(access, "content") && canView(access, "schedule"));
  const ids = visible.flatMap(({ row }) => row.medications.map(({ id }) => id));
  const trackings = findTracking(db, ids);
  const recorded = Map.groupBy(listDosesOfDay(db, ids, day), ({ medicationId }) => medicationId);
  const lastTaken = findLastTaken(db, ids);

  const doses: TodayDose[] = [];
  const unscheduled: Today["unscheduled"] = [];
  const differences: Today["differences"] = [];
  const closeDoses: Today["closeDoses"] = [];
  const { timeZoneChangedAt } = findUser(db, ownerId)!;
  const movedToday = timeZoneChangedAt !== null && doseDay(timeZoneChangedAt, clock) === day;
  let timesMoved = false;
  for (const { row, access } of visible) {
    for (const medication of row.medications) {
      const tracking = trackings.get(medication.id);
      // やめた薬は、もう飲まない。押し忘れた回も、再開するまで知らせない（R-17）。
      if (!tracking || tracking.stopped) continue;
      const stock = presentStock(db, clock, medication, tracking, access, now) ?? undefined;
      const shown = presentMedication(row, medication, access);
      const { manageable } = shown;
      if (manageable && stock?.untaken?.length) differences.push({ medication: shown, stock });
      if (manageable && stock?.waiting?.length) closeDoses.push({ medication: shown, stock });
      // 途中で用法を変えた日には、予定の回と頓服の両方の記録がある。
      const { asNeeded = [], planned = [] } = Object.groupBy(recorded.get(medication.id) ?? [], ({ doseKey }) =>
        doseKey === AS_NEEDED_KEY ? "asNeeded" : "planned",
      );
      const taken = asNeeded.filter(({ cancelled }) => !cancelled);
      const manual = manualStockOf(clock, medication, tracking);
      for (const dose of dosesOfDay(clock, medication, tracking, planned, day, now)) {
        const { key, at, amount } = dose;
        doses.push({
          medication: shown,
          key,
          at: at.toISOString(),
          ...presentKey(key, medication, row.ownTimings),
          amount,
          ...takingOf(manual, tracking, dose),
        });
      }
      const { dosage } = medication;
      if (movedToday && dosage?.kind === "scheduled" && tracking.amount > 0 && medication.fixedTimeZone === null) {
        timesMoved = true;
      }
      // 飲み終わった薬は外す。ただし、最後の 1 回をその日のうちに取り消せるようにする。
      if (dosage?.kind === "scheduled" || (tracking.amount === 0 && taken.length === 0)) continue;
      unscheduled.push({
        medication: shown,
        dosage: dosage && presentDosage(dosage, row.ownTimings),
        stock,
        intake: isAsNeeded(medication.dosageForm, dosage)
          ? {
              amount: amountPerUse(medication),
              lastTakenAt: lastTaken.get(medication.id)?.toISOString() ?? null,
              taken: taken.map(({ id, scheduledAt, amount, scheduleEndedAt }) => ({
                id,
                at: scheduledAt.toISOString(),
                amount: formatAmount(amount),
                cancellable: scheduleEndedAt === null,
              })),
            }
          : null,
      });
    }
  }
  return {
    day,
    doses: doses.sort((a, b) => a.at.localeCompare(b.at)),
    unscheduled,
    // 医師への相談の案内なので、本人にだけ出す。
    timesMoved: timesMoved && ownerId === viewerId,
    differences,
    closeDoses,
  };
}
