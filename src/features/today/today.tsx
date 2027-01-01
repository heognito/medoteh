"use client";

import Link from "next/link";
import { useFormatter, useNow, useTimeZone, useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { todaySchema, type Today, type TodayDose, type UnscheduledMedication } from "../../contract/today.ts";
import { localDay, localTime } from "../../domain/schedule.ts";
import { DEFAULT_TIME_ZONE } from "../../domain/time-zone.ts";
import { toDayTime } from "../../domain/timing.ts";
import { useSession } from "../account/session-gate.tsx";
import type { Handbook } from "../../contract/share.ts";
import { useResource } from "../api.ts";
import { HandbookHeader, handbookPath, HandbookView } from "../sharing/handbooks.tsx";
import { DosageText } from "../dosages/dosage-text.tsx";
import { CloseDoses } from "../stock/close-doses.tsx";
import { MissedDoses } from "../stock/missed-doses.tsx";
import { TimingIcon } from "../timings/timing-icon.tsx";
import { useSlotName, useTimeFormat } from "../timings/timing-text.ts";
import { ErrorMessage, LoadingState } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { Icon } from "../ui/icons.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { COLUMNS, NOTICE, PANEL, PRIMARY_LINK } from "../ui/styles.ts";
import { Intake } from "./intake.tsx";
import { OrderField } from "./order-field.tsx";
import { DoseTaking, TakeTogether, useTaking } from "./taking.tsx";
import { UnitIcon } from "../units/unit-icon.tsx";
import { useUnitName } from "../units/unit-name.ts";

/** 「次の回」の印を付け直す間隔（ミリ秒）。 */
const CLOCK_INTERVAL = 30_000;

/** 薬のアイコンと名前。押すと、その薬の記録を開く。 */
function MedicationLink({ medication: { name, prescriptionId, unit } }: { medication: TodayDose["medication"] }) {
  return (
    <Link className="flex min-h-11 min-w-0 flex-1 items-center gap-3" href={`/prescriptions/${prescriptionId}`}>
      <UnitIcon className="size-9 shrink-0" icon={unit.icon} />
      <span className="min-w-0 text-lg font-bold break-words">{name}</span>
    </Link>
  );
}

/** 同じ時刻に飲む薬。`state` は、すべて押した回か、過ぎた回か、次の回か、その後の回か。 */
function DoseGroup({
  doses,
  day,
  state,
  onChanged,
}: {
  doses: readonly TodayDose[];
  day: string;
  state: "taken" | "past" | "next" | "later";
  onChanged: () => void;
}) {
  const t = useTranslations("Today");
  const format = useFormatter();
  const timeZone = useTimeZone() ?? DEFAULT_TIME_ZONE;
  const timeFormat = useTimeFormat();
  const slotName = useSlotName();
  const unitName = useUnitName();
  const taking = useTaking(onChanged);
  const { at, slot, timing } = doses[0]!;
  const moment = new Date(at);
  const clock = localTime(moment, timeZone);
  // 0 時を過ぎた前の日の分は、設定の画面と同じように 25:00 と書く（R-11）。
  const time = timeFormat(localDay(moment, timeZone) > day ? toDayTime(clock, "26:59") : clock);
  const names = new Set(
    doses.flatMap((dose) => (dose.slot ? slotName(dose.slot, dose.relation) : (dose.timing?.name ?? []))),
  );
  return (
    <li>
      <section aria-label={time} className={`${PANEL} ${state === "next" ? "border-2 border-primary" : ""}`}>
        <div className="flex items-center gap-3">
          <TimingIcon className="size-9 shrink-0" icon={slot ?? timing?.icon ?? "clock"} />
          <h2 className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
            <span className="heading text-2xl">{time}</span>
            <span className="min-w-0 font-bold break-words">{format.list(names, { type: "unit" })}</span>
          </h2>
          {(state === "past" || state === "taken") && (
            <span className="flex shrink-0 items-center gap-1 text-sm font-bold text-sub">
              {/* 押していない回や、答えていない回、飲まなかった回にまで印を付けると、飲んだように見える。 */}
              {!doses.some(({ takable, waiting, skipped }) => takable || waiting || skipped) && <Icon name="check" />}
              {t(state === "past" ? "past" : "allTaken")}
            </span>
          )}
          {state === "next" && (
            <span className="shrink-0 rounded-field bg-primary px-3 py-1 text-sm font-bold text-on-primary">
              {t("next")}
            </span>
          )}
        </div>
        <ul className="flex flex-col gap-3">
          {doses.map(({ medication, amount, ...dose }) => (
            // 1 つの薬の 2 つの回が、同じ時刻に重なることがある。
            <li className="flex flex-col gap-2 border-t border-line pt-1" key={`${medication.id} ${dose.key}`}>
              <div className="flex items-center gap-3">
                <MedicationLink medication={medication} />
                {amount && (
                  <span className="shrink-0 text-lg font-bold">
                    {t("amount", { amount, unit: unitName(medication.unit) })}
                  </span>
                )}
              </div>
              {medication.usage && (
                <p className="pl-12 text-sm break-words whitespace-pre-wrap text-sub">{medication.usage}</p>
              )}
              <DoseTaking dose={{ ...dose, medication, amount }} taking={taking} />
            </li>
          ))}
        </ul>
        <TakeTogether doses={doses} taking={taking} />
      </section>
    </li>
  );
}

/** 飲む時刻が変わった日の案内と、前の回と近すぎるので飲むかを確かめる薬（R-52d）。どちらもなければ何も出さない。 */
function TravelNotice({
  timesMoved,
  closeDoses,
  onChanged,
}: Pick<Today, "timesMoved" | "closeDoses"> & { onChanged: () => void }) {
  const t = useTranslations("Travel");
  const unitName = useUnitName();
  const asking = closeDoses.length > 0;
  if (!timesMoved && !asking) return null;
  const title = t(asking ? "question" : "moved");
  return (
    <section aria-label={title} className={NOTICE}>
      <h2 className="heading text-xl">{title}</h2>
      {timesMoved && <p>{t("movedHelp")}</p>}
      {asking && (
        <ul className={COLUMNS} data-columns>
          {closeDoses.map(({ medication, stock }) => (
            <li className="flex min-w-0 flex-col gap-1 border-t border-current pt-1" key={medication.id}>
              <MedicationLink medication={medication} />
              <CloseDoses
                medication={medication}
                onChanged={onChanged}
                stock={stock}
                unitName={unitName(medication.unit)}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm">{t(asking ? "help" : "advice")}</p>
    </section>
  );
}

/** 残量がずれている薬を 1 つにまとめた知らせ（R-14a）。なければ何も出さない。 */
function Differences({ differences, onChanged }: Pick<Today, "differences"> & { onChanged: () => void }) {
  const t = useTranslations("Missed");
  const unitName = useUnitName();
  if (differences.length === 0) return null;
  return (
    <section aria-label={t("title")} className={NOTICE}>
      <h2 className="heading text-xl">{t("title")}</h2>
      <ul className={COLUMNS} data-columns>
        {differences.map(({ medication, stock }) => (
          <li className="flex min-w-0 flex-col gap-1 border-t border-current pt-1" key={medication.id}>
            <MedicationLink medication={medication} />
            <MissedDoses
              countable={medication.countable}
              medication={medication}
              onChanged={onChanged}
              stock={stock}
              unitName={unitName(medication.unit)}
            />
          </li>
        ))}
      </ul>
      <p className="text-sm">{t("help")}</p>
    </section>
  );
}

/** 時刻の決まっていない薬 1 つ。 */
function UnscheduledItem({ item, onChanged }: { item: UnscheduledMedication; onChanged: () => void }) {
  const t = useTranslations("Today");
  const { medication, dosage, stock } = item;
  const unit = useUnitName()(medication.unit);
  return (
    <li className={PANEL}>
      <div className="flex flex-wrap items-center gap-x-3">
        <MedicationLink medication={medication} />
        {stock && <span className="font-bold">{t("left", { amount: stock.amount, unit })}</span>}
      </div>
      {dosage && <DosageText dosage={dosage} unitName={unit} />}
      {medication.usage && <p className="break-words whitespace-pre-wrap">{medication.usage}</p>}
      <Intake item={item} onChanged={onChanged} unitName={unit} />
    </li>
  );
}

/**
 * まとまりのすべてが、もう済んだ回か（R-19b）。
 * 過ぎても押していない回は、飲み忘れに気づけるように残す。飲むかを確かめる回も、答えるまで残す。
 * 「飲まなかった」と答えた回は、済んだものとする。押せない回は、時刻を過ぎたら済んだものとする。
 */
const isDone = (doses: readonly TodayDose[], now: Date) =>
  doses.every(
    ({ at, taken, skipped, takable, waiting }) => taken || skipped || (!takable && !waiting && new Date(at) <= now),
  );

/** 今日の回を時刻ごとにまとめ、利用者が選んだ順に並べる（R-19a）。 */
function DoseGroups({ day, doses, onChanged }: Pick<Today, "day" | "doses"> & { onChanged: () => void }) {
  const now = useNow({ updateInterval: CLOCK_INTERVAL });
  const groups = [...Map.groupBy(doses, ({ at }) => at)];
  const isTaken = (items: readonly TodayDose[]) => items.every(({ taken }) => taken);
  // 早く押した回と、飲まないと答えた回は、もう済んでいる。
  const next = groups.find(([at, items]) => new Date(at) > now && !isDone(items, now))?.[0];
  // サーバーは時刻の順に返す。並べ替えは、同じ組の中の順を変えない。
  const sorted =
    useSession().user.today.order === "time"
      ? groups
      : groups.toSorted(([, a], [, b]) => Number(isDone(a, now)) - Number(isDone(b, now)));
  return (
    <ul className={COLUMNS} data-columns>
      {sorted.map(([at, items]) => (
        <DoseGroup
          day={day}
          doses={items}
          key={at}
          onChanged={onChanged}
          state={isTaken(items) ? "taken" : at === next ? "next" : new Date(at) <= now ? "past" : "later"}
        />
      ))}
    </ul>
  );
}

/**
 * 最初の画面。今日飲む薬を時刻ごとに並べる（R-19）。タイムゾーンが自動で変わったら、今日の回を読み直す。
 * @param props.owner 手帳の持ち主の ID。自分の手帳なら省略する
 */
export function TodayScreen({ owner = null }: { owner?: number | null }) {
  const { timeZone } = useSession().user;
  const t = useTranslations("Today");
  const title = useTranslations("App")("today");
  return (
    <HandbookView heading={<PageHeader backTo="/" title={title} />} owner={owner}>
      {(handbooks, current, notices) =>
        current && current.timeZone === null ? (
          <>
            <HandbookHeader current={current} handbooks={handbooks} screen="today" />
            {notices}
            <p>{t("notShared")}</p>
          </>
        ) : (
          <TodayContent current={current} handbooks={handbooks} key={timeZone.name} notices={notices} />
        )
      }
    </HandbookView>
  );
}

/** {@link TodayScreen} の中身。ほかの人の手帳では、並び順の設定と、記録を足すボタンを出さない。 */
function TodayContent({
  handbooks,
  current,
  notices,
}: {
  handbooks: readonly Handbook[];
  current: Handbook | null;
  notices: ReactNode;
}) {
  const t = useTranslations();
  const dayFormat = useDayFormat();
  const { stock } = useSession().user;
  const { data, error, reload } = useResource(handbookPath(current?.id ?? null, "/today"), todaySchema);

  useEffect(() => {
    // 開いたままの画面に戻ったときに、昨日の一覧を見せない。
    const update = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [reload]);

  const header = <HandbookHeader current={current} handbooks={handbooks} screen="today" />;
  if (!data) {
    return (
      <>
        {header}
        <LoadingState error={error} reload={reload} />
      </>
    );
  }
  const { day, doses, unscheduled, differences, timesMoved, closeDoses } = data;
  return (
    <>
      {header}
      {notices}
      <TravelNotice closeDoses={closeDoses} onChanged={reload} timesMoved={timesMoved} />
      <Differences differences={differences} onChanged={reload} />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-lg font-bold">{dayFormat.full(day)}</p>
        {doses.length > 0 && !current && <OrderField />}
      </div>
      <ErrorMessage code={error} />
      {doses.length > 0 ? (
        <DoseGroups day={day} doses={doses} onChanged={reload} />
      ) : (
        <p>{t(current ? "Today.sharedEmpty" : "Today.empty")}</p>
      )}
      {unscheduled.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="heading text-xl">{t("Today.unscheduled")}</h2>
          <ul className={COLUMNS} data-columns>
            {unscheduled.map((item) => (
              <UnscheduledItem item={item} key={item.medication.id} onChanged={reload} />
            ))}
          </ul>
        </section>
      )}
      <p className="text-sm text-sub">
        {t(current ? "Today.sharedHelp" : stock.manual ? "Today.helpManual" : "Today.help")}
      </p>
      {doses.length + unscheduled.length === 0 && !current && (
        <Link className={`${PRIMARY_LINK} w-full max-w-xl`} href="/prescriptions/new">
          <Icon name="add" />
          {t("Prescriptions.add")}
        </Link>
      )}
    </>
  );
}
