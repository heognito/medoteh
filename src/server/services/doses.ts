import type { DoseAnswers, DoseInput, TakenDoses, WaitingAnswer } from "../../contract/today.ts";
import { parseAmount } from "../../domain/amount.ts";
import { isAsNeeded } from "../../domain/dosage.ts";
import { doseDay } from "../../domain/schedule.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import * as repository from "../repositories/stock.ts";
import { requireMedication } from "./prescriptions.ts";
import { deduct, dosesOfDay, manualStockOf, takingOf, untakenOf, zoneOf } from "./stock.ts";

/**
 * 頓服を今飲んだことを記録し、残量を減らす（R-18a）。
 * @throws {AppError} `not_found`、`forbidden`。頓服でないか、残量がなければ `invalid_request`。やめた薬なら `dose_not_takable`
 */
export function takeDose(viewerId: number, medicationId: number, input: DoseInput): void {
  getDatabase().transaction(
    (tx) => {
      const { medication, clock } = requireMedication(tx, viewerId, medicationId, ["schedule"]);
      const tracking = repository.findTracking(tx, [medicationId]).get(medicationId);
      // 予定のある薬をここで減らすと、定期処理と合わせて 2 度減る。
      if (!isAsNeeded(medication.dosageForm, medication.dosage) || !tracking?.amount) {
        throw new AppError("invalid_request");
      }
      if (tracking.stopped) throw new AppError("dose_not_takable");
      const now = new Date();
      const amount = parseAmount(input.amount);
      const doseEventId = repository.saveDoseEvent(tx, {
        scheduleId: tracking.schedule.id,
        scheduledAt: now,
        day: doseDay(now, clock),
        doseKey: repository.AS_NEEDED_KEY,
        timeZone: clock.timeZone,
        amount,
      });
      // 同じ時点の記録がすでにあれば、同じ操作が重なったものとみなす。
      if (doseEventId === undefined) return;
      deduct(tx, medicationId, "auto", doseEventId, tracking.amount, amount, now);
    },
    { behavior: "immediate" },
  );
}

/** 前の回と近すぎて止めていた回を、飲むことにする。過ぎていれば、自動の残量からすぐに減らす。まだなら、予定の時刻に減る。 */
function releaseDose(
  db: Executor,
  medicationId: number,
  tracking: repository.Tracking,
  dose: repository.DoseRecord,
  now: Date,
): void {
  repository.updateHold(db, [dose.id], null);
  if (dose.scheduledAt <= now) deduct(db, medicationId, "auto", dose.id, tracking.amount, dose.amount, now);
}

/**
 * 前の回と近すぎる回を、飲むかどうかに答える（R-52d、ADR-0015）。何日後でも答えられる。
 * 予定の時刻を過ぎてから飲んだと答えたら、手動の残量も減らす。押し忘れとして、もう一度聞かないためである。
 * @throws {AppError} `not_found`、`forbidden`。飲むかを聞いていない回なら `dose_not_takable`
 */
export function answerWaitingDose(viewerId: number, id: number, { answer }: WaitingAnswer): void {
  getDatabase().transaction(
    (tx) => {
      const dose = repository.findDose(tx, id);
      if (!dose) throw new AppError("not_found");
      const { medicationId } = dose;
      const { medication, clock } = requireMedication(tx, viewerId, medicationId, ["schedule"]);
      const tracking = repository.findTracking(tx, [medicationId]).get(medicationId);
      // 2 度押されて、もう同じ答えになっていれば、何もしない。
      if (dose.previousAt && dose.hold === (answer === "take" ? null : "skipped")) return;
      if (!tracking || tracking.stopped || !tracking.waiting.some((item) => item.id === id)) {
        throw new AppError("dose_not_takable");
      }
      if (answer === "skip") {
        repository.updateHold(tx, [id], "skipped");
        return;
      }
      const now = new Date();
      releaseDose(tx, medicationId, tracking, dose, now);
      const manual = manualStockOf(clock, medication, tracking);
      if (manual && dose.scheduledAt <= now) {
        deduct(tx, medicationId, "manual", id, manual.amount, dose.amount, now);
      }
    },
    { behavior: "immediate" },
  );
}

/**
 * 予定された 1 回を飲んだことを記録し、手動の残量を減らす。
 * @throws {AppError} `not_found`、`forbidden`、`dose_not_takable`
 */
function takeScheduledDose(
  db: Executor,
  viewerId: number,
  { medicationId, key, at }: TakenDoses["doses"][number],
  now: Date,
): void {
  const { medication, clock } = requireMedication(db, viewerId, medicationId, ["schedule"]);
  const tracking = repository.findTracking(db, [medicationId]).get(medicationId);
  const manual = tracking && manualStockOf(clock, medication, tracking);
  if (!manual) throw new AppError("dose_not_takable");
  const day = doseDay(now, clock);
  const recorded = repository.listDosesOfDay(db, [medicationId], day);
  // 送られた時刻を信用せず、画面に出したものと同じ計算で、今日の回を探す。
  const dose = dosesOfDay(clock, medication, tracking, recorded, day, now).find(
    (item) => item.key === key && item.at.getTime() === new Date(at).getTime(),
  );
  if (!dose) throw new AppError("dose_not_takable");
  const { takable, taken } = takingOf(manual, tracking, dose);
  // 2 度押されても、1 度だけ記録する。
  if (taken) return;
  if (!takable) throw new AppError("dose_not_takable");
  const amount = parseAmount(dose.amount!);
  // 飲むかを聞いている回なら、「飲んだ」を答えとする。
  if (dose.record?.hold === "waiting") releaseDose(db, medicationId, tracking, dose.record, now);
  const doseEventId =
    dose.record?.id ??
    repository.saveDoseEvent(db, {
      scheduleId: tracking.schedule.id,
      scheduledAt: dose.at,
      day,
      doseKey: key,
      timeZone: zoneOf(clock, medication),
      amount,
    })!;
  deduct(db, medicationId, "manual", doseEventId, manual.amount, amount, now);
}

/**
 * 今日の、予定された回を飲んだことをまとめて記録する（R-13）。予定の時刻より前でもよい。
 * 1 つでも記録できなければ、すべて記録しない。
 * @throws {AppError} `not_found`、`forbidden`。手動の管理が OFF か、今日の回でなければ `dose_not_takable`
 */
export function takeScheduledDoses(viewerId: number, { doses }: TakenDoses): void {
  getDatabase().transaction(
    (tx) => {
      const now = new Date();
      for (const dose of doses) takeScheduledDose(tx, viewerId, dose, now);
    },
    { behavior: "immediate" },
  );
}

/**
 * 押し忘れた回に、飲んだかどうかをまとめて答える（R-14b）。前の日の回にも答えられる。
 * 飲んだなら手動の残量を減らし、飲まなかったなら自動の残量に戻す（ADR-0013）。
 * 1 つでも答えられなければ、すべて記録しない。
 * @throws {AppError} `not_found`、`forbidden`。押し忘れた回でなければ `dose_not_takable`
 */
export function answerDoses(viewerId: number, medicationId: number, { answer, doses }: DoseAnswers): void {
  getDatabase().transaction(
    (tx) => {
      const { medication, clock } = requireMedication(tx, viewerId, medicationId, ["schedule"]);
      const tracking = repository.findTracking(tx, [medicationId]).get(medicationId);
      const manual = tracking && manualStockOf(clock, medication, tracking);
      if (!manual) throw new AppError("dose_not_takable");
      const now = new Date();
      const untaken = new Map(untakenOf(tx, clock, medication, tracking, now).map((dose) => [dose.id, dose]));
      let left = manual.amount;
      for (const id of new Set(doses)) {
        const dose = untaken.get(id);
        if (!dose) {
          // 2 度押されて、もう同じ答えになっていれば、何もしない。
          const answered = repository.findDose(tx, id);
          if (answered?.medicationId === medicationId && answered[answer]) continue;
          throw new AppError("dose_not_takable");
        }
        if (answer === "taken") left -= deduct(tx, medicationId, "manual", id, left, dose.amount, now);
        else {
          const entry = { medicationId, ledger: "auto", reason: "skip", doseEventId: id, createdAt: now } as const;
          repository.insertStockEntry(tx, { ...entry, amount: dose.deducted });
        }
      }
    },
    { behavior: "immediate" },
  );
}

/**
 * 今日の「飲んだ」か「飲まなかった」の記録を取り消し、残量を元に戻す。服薬の行は消さず、打ち消す行を足す。
 * 頓服と「飲まなかった」では自動の台帳を、予定された回の「飲んだ」では手動の台帳を戻す（ADR-0013）。
 * @throws {AppError} `not_found`、`forbidden`。前の日の分、数え直す前の分、押していない分なら `dose_not_cancellable`
 */
export function cancelDose(viewerId: number, id: number): void {
  getDatabase().transaction(
    (tx) => {
      const dose = repository.findDose(tx, id);
      if (!dose || dose.cancelled) throw new AppError("not_found");
      const { medicationId } = dose;
      const { medication, clock } = requireMedication(tx, viewerId, medicationId, ["schedule"]);
      const asNeeded = dose.doseKey === repository.AS_NEEDED_KEY;
      const tracking = repository.findTracking(tx, [medicationId]).get(medicationId);
      const manual = tracking ? manualStockOf(clock, medication, tracking) : null;
      const now = new Date();
      const today = dose.day === doseDay(now, clock);
      if (dose.hold === "skipped") {
        if (!today || dose.scheduleEndedAt) throw new AppError("dose_not_cancellable");
        // 飲むかを、もう一度聞く。
        repository.updateHold(tx, [id], "waiting");
        return;
      }
      if (tracking && manual && dose.skipped) {
        if (!today || dose.skipped.at < manual.since) throw new AppError("dose_not_cancellable");
        deduct(tx, medicationId, "auto", id, tracking.amount, dose.skipped.change, now, "unskip");
        return;
      }
      const change = asNeeded ? dose.change : manual && dose.taken && dose.taken.change;
      // 数え直した残量は、この服薬の後のものなので、戻すと多くなる。
      const counted = asNeeded ? dose.scheduleEndedAt !== null : !manual || !dose.taken || dose.taken.at < manual.since;
      if (change === null || counted || !today) throw new AppError("dose_not_cancellable");
      repository.insertStockEntry(tx, {
        medicationId,
        ledger: asNeeded ? "auto" : "manual",
        reason: "cancel",
        doseEventId: id,
        // 残量が足りなかったときは、実際に減らした分だけを戻す。
        amount: 0 - change,
        createdAt: now,
      });
    },
    { behavior: "immediate" },
  );
}
