import type { DosageInput } from "../../contract/dosage.ts";
import { MAX_UNTAKEN, type MedicationStock } from "../../contract/prescription.ts";
import type { TodayDose } from "../../contract/today.ts";
import { formatAmount, parseAmount } from "../../domain/amount.ts";
import {
  automaticDailyAmount,
  doseDay,
  dosesBetween,
  localDay,
  SAME_DOSE_MS,
  upcomingDoses,
  type DoseClock,
  type PlannedDose,
} from "../../domain/schedule.ts";
import type { AppDatabase, Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { insertStatusChange } from "../repositories/status.ts";
import * as repository from "../repositories/stock.ts";
import { findTimingSettings, listOwnTimings } from "../repositories/timings.ts";
import { findUser } from "../repositories/users.ts";
import { canView, type Access } from "./access.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 初めて飲む回として選べる範囲。登録した日にもう飲んだ回から、少し先の旅行の後までを含める。 */
const FIRST_DOSE_PAST_MS = 2 * DAY_MS;
const FIRST_DOSE_FUTURE_MS = 366 * DAY_MS;

/** 予定の計算に使う、薬の列。 */
export interface Medication {
  readonly id: number;
  readonly dosage: DosageInput | null;
  /** どこにいても、この地域の時刻で飲む。`null` なら、利用者のタイムゾーンの時刻で飲む。 */
  readonly fixedTimeZone: string | null;
}

/** 飲む時刻を決める設定と、残量の管理のしかた。 */
export interface UserClock extends DoseClock {
  /** 手動の管理が ON か（ADR-0013）。 */
  readonly manualStock: boolean;
  /** 「飲んだ」の押し忘れとみなすまでに待つ時間（分、R-14）。 */
  readonly overdueMinutes: number;
  /** 移った後に、前の回と近すぎる回を確かめるか（ADR-0015）。 */
  readonly confirmCloseDoses: boolean;
}

/** 利用者の、飲む時刻と残量の設定をまとめて読む。 */
export function clockOf(db: Executor, userId: number): UserClock {
  const { timeZone, manualStock, overdueMinutes, confirmCloseDoses } = findUser(db, userId)!;
  return {
    timeZone,
    manualStock,
    overdueMinutes,
    confirmCloseDoses,
    settings: findTimingSettings(db, userId),
    own: listOwnTimings(db, userId),
  };
}

/** 薬の飲む時刻を決めるタイムゾーンを返す（ADR-0015）。 */
export const zoneOf = ({ timeZone }: DoseClock, { fixedTimeZone }: Pick<Medication, "fixedTimeZone">): string =>
  fixedTimeZone ?? timeZone;

/** 薬の飲む時刻を決める設定を返す。 */
const clockFor = (clock: DoseClock, medication: Medication): DoseClock => ({
  ...clock,
  timeZone: zoneOf(clock, medication),
});

/**
 * 「元の場所の時刻のまま」の薬の回を、利用者が今いる場所での日の分とする。日本の朝は、アメリカでは前の日の夕方になる。
 * 飲む日かどうかは、元の場所の曜日や「1 日おき」で決めてから、ここで日付だけを直す。
 */
const inUserDays = (clock: DoseClock, { fixedTimeZone }: Medication, doses: PlannedDose[]): PlannedDose[] =>
  fixedTimeZone === null ? doses : doses.map((dose) => ({ ...dose, day: doseDay(dose.at, clock) }));

/** 薬の、ある期間に飲む回を返す。引数の意味は {@link dosesBetween} と同じ。 */
export const planBetween = (
  clock: DoseClock,
  medication: Medication,
  anchorDay: string | null,
  after: Date,
  until: Date,
): PlannedDose[] =>
  inUserDays(clock, medication, dosesBetween(medication.dosage, clockFor(clock, medication), anchorDay, after, until));

/** 薬の、指定した時点より後の、しばらくの間の回を返す。 */
export const planAfter = (
  clock: DoseClock,
  medication: Medication,
  anchorDay: string | null,
  after: Date,
): PlannedDose[] =>
  inUserDays(clock, medication, upcomingDoses(medication.dosage, clockFor(clock, medication), anchorDay, after));

/** 薬 1 つの、数えている状態。数えていなければ `undefined`。 */
const trackingOf = (db: Executor, medicationId: number) =>
  repository.findTracking(db, [medicationId]).get(medicationId);

/**
 * 時刻を変えただけの、すでに飲んだ回か。
 *
 * 朝の分を飲んだ後で朝食の時刻を遅くすると、同じ日の朝がもう一度来る。それを 2 回目として数えない。
 * 日の区切りを変えたときは、次の日の回が同じ日の分に見えるので、時刻が近いことも調べる。
 * タイムゾーンが変わったときは、現地の時刻でもう一度飲むので、同じ回とみなさない（ADR-0015）。
 */
export const isMoved = (dose: PlannedDose, timeZone: string, recent: repository.Tracking["recent"]): boolean =>
  recent.some(({ doseKey, day, scheduledAt, ...event }) => {
    if (doseKey !== dose.key) return false;
    const later = dose.at.getTime() - scheduledAt.getTime();
    // 時点まで同じなら、どのタイムゾーンで記録したものでも同じ回である。
    return later === 0 || (day === dose.day && event.timeZone === timeZone && later < SAME_DOSE_MS);
  });

/**
 * 服薬 1 回の分を、台帳から減らす。1 回分に足りなければ、残りだけを減らす。残量は負にしない。
 * @param left 今の残量
 * @param reason `unskip` は、「飲まなかった」を取り消して、もう一度減らすときに使う
 * @returns 減らした量
 */
export function deduct(
  db: Executor,
  medicationId: number,
  ledger: "auto" | "manual",
  doseEventId: number,
  left: number,
  amount: number,
  now: Date,
  reason: "dose" | "unskip" = "dose",
): number {
  const used = Math.min(left, amount);
  // `-used` では、0 が負の 0 になる。
  const entry = { medicationId, ledger, reason, doseEventId, amount: 0 - used, createdAt: now } as const;
  repository.insertStockEntry(db, entry);
  return used;
}

/**
 * 今までの服薬を残量に反映する。何度呼んでも、同じ回は 1 度しか減らさない（R-12）。
 *
 * 用法や時刻を変える処理は、変える前に必ずこれを呼ぶ。呼ばないと、過ぎた回が新しい設定で計算される。
 * @param options.force 反映する回がなくても、ここまで見たことを記録するか。設定を変える前に呼ぶときに使う
 */
export function settleDoses(
  db: Executor,
  clock: DoseClock,
  medication: Medication,
  tracking: repository.Tracking,
  now: Date,
  { force }: { force: boolean },
): void {
  const { schedule, recent } = tracking;
  // やめた薬は減らさない。やめる前の回は、やめたときに反映してある。
  if (tracking.stopped || schedule.settledUntil >= now) return;
  const timeZone = zoneOf(clock, medication);
  const planned =
    automaticDailyAmount(medication.dosage) === null
      ? []
      : planBetween(clock, medication, schedule.anchorDay, schedule.settledUntil, now)
          .filter((dose) => !isMoved(dose, timeZone, recent))
          .map(({ day, key: doseKey, at: scheduledAt, amount }) => ({
            values: { day, doseKey, scheduledAt, timeZone, amount: parseAmount(amount!) },
            id: null,
          }));
  // 早く「飲んだ」を押した回は、後で用法や時刻を変えても、押したときの時刻と量で減らす（ADR-0013）。
  const early = tracking.pending
    .filter(({ scheduledAt }) => scheduledAt <= now)
    .map((values) => ({ values, id: values.id }));
  const due = [...planned, ...early].sort((a, b) => a.values.scheduledAt.getTime() - b.values.scheduledAt.getTime());
  let left = tracking.amount;
  for (const { values, id } of due) {
    // 飲み終わったら、予定の回は記録しない。押した回は、もう待たなくてよいことを記録する。
    if (left === 0 && id === null) continue;
    const doseEventId = id ?? repository.saveDoseEvent(db, { ...values, scheduleId: schedule.id });
    if (doseEventId !== undefined) left -= deduct(db, medication.id, "auto", doseEventId, left, values.amount, now);
  }
  // 毎分の処理で、回がないときまで書き込むと、記憶装置を傷める。
  if (force || due.length > 0) repository.updateSchedule(db, schedule.id, { settledUntil: now });
}

/** 薬 1 つの服薬を、今まで反映する。数えていない薬では何もしない。 */
export function settleMedication(db: Executor, clock: DoseClock, medication: Medication, now: Date): void {
  const tracking = trackingOf(db, medication.id);
  if (tracking) settleDoses(db, clock, medication, tracking, now, { force: true });
}

/**
 * 早く「飲んだ」を押した分を、予定の時刻を待たずに、自動の残量から減らす。
 * @returns 減らした後の残量
 */
export function deductPending(
  db: Executor,
  medicationId: number,
  { amount, pending }: Pick<repository.Tracking, "amount" | "pending">,
  now: Date,
): number {
  return pending.reduce(
    (left, dose) => left - deduct(db, medicationId, "auto", dose.id, left, dose.amount, now),
    amount,
  );
}

/** 利用者のすべての薬の服薬を、今まで反映する。時刻の設定とタイムゾーンを変える前に呼ぶ。 */
export function settleUser(db: Executor, userId: number, now: Date): void {
  const clock = clockOf(db, userId);
  for (const medication of repository.listTrackedMedications(db, userId)) {
    settleMedication(db, clock, medication, now);
  }
}

/** 台帳に、残量を `amount` にするための増減を足す。変わらなければ何もしない。 */
function changeAmount(
  db: Executor,
  medicationId: number,
  ledger: "auto" | "manual",
  current: number,
  amount: number,
  reason: "start" | "adjust" | "return",
  now: Date,
): void {
  if (amount === current) return;
  repository.insertStockEntry(db, { medicationId, ledger, amount: amount - current, reason, createdAt: now });
}

/** 服薬の量の合計。 */
export const sumOf = (events: readonly { readonly amount: number }[]): number =>
  events.reduce((sum, { amount }) => sum + amount, 0);

/** 今使っている手動の残量を返す。手動の管理が OFF のときと、自動で減らない薬では `null`（ADR-0013）。 */
export const manualStockOf = (
  { manualStock }: UserClock,
  { dosage }: Pick<Medication, "dosage">,
  { manual }: repository.Tracking,
): repository.ManualStock | null => (manualStock && automaticDailyAmount(dosage) !== null ? manual : null);

/**
 * 待つ時間が過ぎても「飲んだ」を押していない回を、早い順に返す（R-14、ADR-0013）。
 * 手動の残量を使っていない薬と、やめている薬では、いつも空になる。やめる前の回は、再開するとまた返す（ADR-0014）。
 */
export function untakenOf(
  db: Executor,
  clock: UserClock,
  medication: Medication,
  tracking: repository.Tracking,
  now: Date,
): repository.UntakenDose[] {
  const manual = manualStockOf(clock, medication, tracking);
  if (!manual || tracking.stopped) return [];
  const until = new Date(now.getTime() - clock.overdueMinutes * 60_000);
  // 手動の残量を数え始める前の回は、始めの残量にもう入っている。
  return repository.listUntaken(db, tracking.schedule.id, manual.since, until, MAX_UNTAKEN);
}

/**
 * 手動の残量を、自動の残量に合わせる。自動で減らない薬では何もしない。
 * 増減がなくても行を足す。その時点より前の服薬が、もう残量に入っていることを表すためである。
 */
function alignManualStock(
  db: Executor,
  { id: medicationId, dosage }: Pick<Medication, "id" | "dosage">,
  now: Date,
): void {
  if (automaticDailyAmount(dosage) === null) return;
  const { amount, manual, pending } = trackingOf(db, medicationId)!;
  // 早く押した分は、後で自動の残量からだけ減る。先に引いておかないと、その時刻にずれる。
  const target = Math.max(0, amount - sumOf(pending));
  const entry = { medicationId, ledger: "manual", reason: "start", createdAt: now } as const;
  repository.insertStockEntry(db, { ...entry, amount: target - (manual?.amount ?? 0) });
}

/** 利用者のすべての薬で、手動の残量を自動の残量から始める。先に {@link settleUser} を呼んでおく。 */
export function startManualStock(db: Executor, userId: number, now: Date): void {
  // ごみ箱の記録も、元に戻したときに古い残量が出ないように合わせておく。
  for (const medication of repository.listAllTracked(db, userId)) alignManualStock(db, medication, now);
}

/** 「1 日おき」を数え始める日。次に飲む回の日とし、予定がなければ今日とする。どちらも、飲む時刻を決める場所の日付とする。 */
const anchorOf = (medication: Medication, clock: DoseClock, after: Date): string =>
  upcomingDoses(medication.dosage, clockFor(clock, medication), null, after)[0]?.day ??
  localDay(after, zoneOf(clock, medication));

/**
 * 残量を数え始める。すでに数えていれば、指定した残量と回から数え直す。
 * @param amount 今の残量（10 万倍した整数）
 * @param firstDoseAt 初めに数える回の時点。`null` なら、今から次の回とし、すでに数えていれば今の予定を続ける。過ぎた時点なら、その分をすぐに減らす
 * @throws {AppError} `firstDoseAt` が選べる範囲になければ `invalid_request`
 */
export function startTracking(
  db: Executor,
  clock: UserClock,
  medication: Medication,
  amount: number,
  firstDoseAt: Date | null,
  now: Date,
): void {
  const distance = firstDoseAt ? firstDoseAt.getTime() - now.getTime() : 0;
  if (distance < -FIRST_DOSE_PAST_MS || distance > FIRST_DOSE_FUTURE_MS) throw new AppError("invalid_request");
  const current = trackingOf(db, medication.id);
  if (current) repository.updateSchedule(db, current.schedule.id, { endedAt: now });
  // 早く飲んだ分は、入力された実数にもう入っている。後でもう一度減らさないよう、ここで減らしたことにする。
  // 近すぎて飲むかを聞いた、これからの回も、答えを引き継ぐ。
  const early = current
    ? [...current.pending, ...current.recent.filter(({ hold, scheduledAt }) => hold && scheduledAt > now)]
    : [];
  const left = current ? deductPending(db, medication.id, current, now) : 0;
  changeAmount(db, medication.id, "auto", left, amount, current ? "adjust" : "start", now);
  // 選んだ回そのものも含めるため、直前から始める。
  // 選ばずに数え直すときは、先の日から始まる予定も、「1 日おき」の飲む日も変えない。
  const running = firstDoseAt ? undefined : current?.schedule;
  const settledUntil = firstDoseAt
    ? new Date(firstDoseAt.getTime() - 1)
    : new Date(Math.max(now.getTime(), running?.settledUntil.getTime() ?? 0));
  const scheduleId = repository.insertSchedule(db, {
    medicationId: medication.id,
    anchorDay: running?.anchorDay ?? anchorOf(medication, clock, settledUntil),
    settledUntil,
    createdAt: now,
  });
  // 次に飲む回を選んだときは、その回から数える。選ばなければ、早く飲んだ回を飛ばす。
  if (!firstDoseAt) {
    repository.moveDoseEvents(
      db,
      early.map(({ id }) => id),
      scheduleId,
    );
  }
  settleMedication(db, clock, medication, now);
  // もう飲んだ回から始めたときも、その分を引いた数で始める。
  if (clock.manualStock) alignManualStock(db, medication, now);
}

/** 残量を数えるのをやめ、0 にする。服薬の履歴は残す（R-15a）。もう一度購入したときのために、中止も解く。 */
export function stopTracking(db: Executor, clock: UserClock, medication: Medication, now: Date): void {
  const current = trackingOf(db, medication.id);
  if (!current) return;
  changeAmount(db, medication.id, "auto", current.amount, 0, "return", now);
  const manual = manualStockOf(clock, medication, current);
  if (manual) changeAmount(db, medication.id, "manual", manual.amount, 0, "return", now);
  repository.updateSchedule(db, current.schedule.id, { endedAt: now });
  if (current.stopped) {
    insertStatusChange(db, { medicationId: medication.id, status: "resumed", together: false, createdAt: now });
  }
}

/**
 * 数えている薬の内容を直した後で、残量と予定を合わせる。直す前に {@link settleMedication} を呼んでおく。
 * @param before 直す前の用法と総量
 * @param after 直した後の用法と総量
 */
export function followCorrection(
  db: Executor,
  clock: UserClock,
  medication: Pick<Medication, "id" | "fixedTimeZone">,
  before: { dosage: DosageInput | null; total: number | null },
  after: { dosage: DosageInput | null; total: number | null },
  now: Date,
): void {
  const medicationId = medication.id;
  const current = trackingOf(db, medicationId);
  if (!current) return;
  if (before.total !== null && after.total !== null) {
    // もう飲んだ分は変わらないので、総量の差だけを動かす。
    const change = after.total - before.total;
    changeAmount(db, medicationId, "auto", current.amount, Math.max(0, current.amount + change), "adjust", now);
    const manual = manualStockOf(clock, before, current);
    if (manual) {
      changeAmount(db, medicationId, "manual", manual.amount, Math.max(0, manual.amount + change), "adjust", now);
    }
  }
  if (clock.manualStock && automaticDailyAmount(before.dosage) === null) {
    // 自動で減る薬に変わったら、その時点から手動の残量も持つ。
    alignManualStock(db, { id: medicationId, dosage: after.dosage }, now);
  }
  if (dayRuleOf(before.dosage) !== dayRuleOf(after.dosage)) {
    const from = new Date(Math.max(current.schedule.settledUntil.getTime(), now.getTime()));
    repository.updateSchedule(db, current.schedule.id, {
      anchorDay: anchorOf({ ...medication, dosage: after.dosage }, clock, from),
    });
  }
}

const dayRuleOf = (dosage: DosageInput | null) => (dosage?.kind === "scheduled" ? dosage.dayRule : null);

/** 止まっていた間の服薬を数えずに、今から予定を再び動かす。やめた薬の再開や、ごみ箱の記録と削除したアカウントを戻したときに使う。 */
export function skipPausedDoses(db: Executor, medicationIds: readonly number[], now: Date): void {
  for (const { schedule, waiting } of repository.findTracking(db, medicationIds).values()) {
    // 止まっていた間に過ぎた回は、飲むかを聞いていたものも含めて、もう数えない。
    const passed = waiting.filter(({ scheduledAt }) => scheduledAt > schedule.settledUntil && scheduledAt <= now);
    repository.updateHold(
      db,
      passed.map(({ id }) => id),
      null,
    );
    if (schedule.settledUntil < now) repository.updateSchedule(db, schedule.id, { settledUntil: now });
  }
}

/**
 * 今の残量と、次に飲む時点を、応答の形に直す（R-10）。
 * @param tracking 数えていなければ `undefined`
 * @returns 残量を見る権限がなければ `undefined`、数えていなければ `null`
 */
export function presentStock(
  db: Executor,
  clock: UserClock,
  medication: Medication,
  tracking: repository.Tracking | undefined,
  access: Access,
  now: Date,
): MedicationStock | null | undefined {
  if (!canView(access, "stock")) return undefined;
  if (!tracking) return null;
  const { schedule, amount, recent, waiting, stopped } = tracking;
  const { dosage } = medication;
  const manual = manualStockOf(clock, medication, tracking);
  const daily = automaticDailyAmount(dosage);
  const running = daily !== null && amount > 0 && !stopped;
  const from = new Date(Math.max(schedule.settledUntil.getTime(), now.getTime()));
  const next = running
    ? planAfter(clock, medication, schedule.anchorDay, from).find(
        (dose) => !isMoved(dose, zoneOf(clock, medication), recent),
      )
    : undefined;
  return {
    amount: formatAmount(amount),
    manualAmount: manual && formatAmount(manual.amount),
    automatic: daily !== null,
    daysLeft: daily === null ? null : Math.floor(amount / daily),
    ...(canView(access, "schedule") && {
      nextDoseAt: next?.at.toISOString() ?? null,
      untaken: untakenOf(db, clock, medication, tracking, now).map(({ id, scheduledAt, deducted }) => ({
        id,
        at: scheduledAt.toISOString(),
        amount: formatAmount(deducted),
      })),
      // やめている間は、飲むかを聞かない。再開すると、また聞く。
      waiting: (stopped ? [] : waiting).map(({ id, scheduledAt, previousAt, amount }) => ({
        id,
        at: scheduledAt.toISOString(),
        previousAt: previousAt!.toISOString(),
        amount: formatAmount(amount),
      })),
    }),
  };
}

/**
 * 指定した日の回のうち、まだ記録していないものを返す。残量がなくなった後の回は含めない。
 * 量を決めていない薬は記録しないので、その日のすべての回を返す。
 */
function dosesLeft(
  clock: DoseClock,
  medication: Medication,
  { schedule, amount, recent, pending, stopped }: repository.Tracking,
  day: string,
  now: Date,
): PlannedDose[] {
  if (stopped) return [];
  const automatic = automaticDailyAmount(medication.dosage) !== null;
  // 日の区切りと時差によらず、その日の終わりまでを含む長さにする。
  const until = new Date(now.getTime() + 2 * DAY_MS);
  const after = automatic ? schedule.settledUntil : new Date(now.getTime() - 2 * DAY_MS);
  let left = amount - sumOf(pending);
  return planBetween(clock, medication, schedule.anchorDay, after, until)
    .filter((dose) => !automatic || !isMoved(dose, zoneOf(clock, medication), recent))
    .filter((dose) => {
      const enough = left > 0;
      if (automatic) left -= parseAmount(dose.amount!);
      return enough && dose.day === day;
    });
}

/** 今日の 1 回分。 */
export interface DayDose extends Pick<PlannedDose, "key" | "at" | "amount"> {
  /** 記録した服薬。まだの回では `null`。 */
  readonly record: repository.DoseRecord | null;
}

/**
 * 薬 1 つの、今日の回をすべて返す。記録した回はそのときの内容で、まだの回は今の設定で返す。
 * @param recorded その日の、予定のある服薬の記録
 */
export function dosesOfDay(
  clock: DoseClock,
  medication: Medication,
  tracking: repository.Tracking,
  recorded: readonly repository.DoseRecord[],
  day: string,
  now: Date,
): DayDose[] {
  const doses: DayDose[] = [
    ...recorded
      // 早く押して取り消した回は、まだの回に戻す。
      .filter(({ change, taken, hold }) => change !== null || taken || hold)
      .map((record) => ({
        key: record.doseKey,
        at: record.scheduledAt,
        amount: formatAmount(record.amount),
        record,
      })),
    ...dosesLeft(clock, medication, tracking, day, now).map((dose) => ({ ...dose, record: null })),
  ];
  // 数え直すと、同じ回を 2 度記録することがある。1 回の服薬としてだけ扱う。
  return [...new Map(doses.map((dose) => [`${dose.key} ${dose.at.getTime()}`, dose])).values()];
}

/**
 * 「飲んだ」を押せるかと、押したか「飲まなかった」と答えた後なら、その記録を返す（R-13a、R-14d）。
 * 前の回と近すぎて止めた回は、手動の管理が OFF でも、「飲まない」と答えた記録を返す（ADR-0015）。
 * @param manual 今使っている手動の残量。使っていなければ、ほかの回にはどちらもないものとする
 */
export function takingOf(
  manual: repository.ManualStock | null,
  { schedule }: repository.Tracking,
  { at, record }: DayDose,
): Pick<TodayDose, "takable" | "waiting" | "taken" | "skipped"> {
  if (record?.hold === "skipped") {
    const skipped = { id: record.id, cancellable: record.scheduleId === schedule.id };
    return { takable: false, waiting: false, taken: null, skipped };
  }
  // 答えを待っている回では、「飲んだ」を押すことも答えになる。残量を数え直す前の回には、もう答えられない。
  if (record?.hold === "waiting") {
    const waiting = record.scheduleId === schedule.id;
    return { takable: waiting && manual !== null, waiting, taken: null, skipped: null };
  }
  return { waiting: false, ...manualTakingOf(manual, { at, record }) };
}

/** {@link takingOf} のうち、ふつうの回の分。 */
function manualTakingOf(
  manual: repository.ManualStock | null,
  { at, record }: Pick<DayDose, "at" | "record">,
): Pick<TodayDose, "takable" | "taken" | "skipped"> {
  if (!manual) return { takable: false, taken: null, skipped: null };
  if (record?.skipped) {
    const { id, skipped } = record;
    return { takable: false, taken: null, skipped: { id, cancellable: skipped.at >= manual.since } };
  }
  const taken = record?.taken;
  // 手動の残量を数え始める前の服薬は、始めの残量にもう入っている。
  if (!taken) return { takable: at > manual.since, taken: null, skipped: null };
  return {
    takable: false,
    taken: { id: record.id, at: taken.at.toISOString(), cancellable: taken.at >= manual.since },
    skipped: null,
  };
}

/**
 * 全員の服薬を、今まで反映する（定期処理）。止まっていた間の分もまとめて反映する（R-36）。
 * 利用者ごとにコミットし、1 人の失敗でほかの人の処理を止めない。
 * @returns 失敗した利用者の数
 */
export function settleEveryone(database: AppDatabase, now: Date): number {
  let failures = 0;
  const byUser = Map.groupBy(repository.listTrackedMedications(database), ({ userId }) => userId);
  for (const userId of byUser.keys()) {
    try {
      database.transaction(
        (tx) => {
          const clock = clockOf(tx, userId);
          // 上の一覧を読んだ後に変わったかもしれないので、書き込みを止めてから読み直す。
          const medications = repository.listTrackedMedications(tx, userId);
          const trackings = repository.findTracking(
            tx,
            medications.map(({ id }) => id),
          );
          for (const medication of medications) {
            settleDoses(tx, clock, medication, trackings.get(medication.id)!, now, { force: false });
          }
        },
        { behavior: "immediate" },
      );
    } catch {
      // 例外の文には記録の値が入ることがあるので、ログに出さず、数だけを返す。
      failures += 1;
    }
  }
  return failures;
}
