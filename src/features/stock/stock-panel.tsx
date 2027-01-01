"use client";

import { useFormatter, useTimeZone, useTranslations } from "next-intl";
import { useState } from "react";
import type { MedicationStock, Prescription } from "../../contract/prescription.ts";
import { DosePlaceField } from "../time-zone/dose-place-field.tsx";
import { Button } from "../ui/controls.tsx";
import { NOTICE } from "../ui/styles.ts";
import { CloseDoses } from "./close-doses.tsx";
import { DOSE_TIME } from "./first-dose-field.tsx";
import { MissedDoses } from "./missed-doses.tsx";
import { StockDialog } from "./stock-dialog.tsx";

type Medication = Prescription["medications"][number];

/** 手動の管理が ON のときに、2 つの残量を並べる（R-13）。 */
function LedgerText({ stock: { amount, manualAmount }, unitName }: { stock: MedicationStock; unitName: string }) {
  const t = useTranslations("Stock");
  if (manualAmount === null) return null;
  const rows = [
    ["automaticAmount", amount],
    ["manualAmount", manualAmount],
  ] as const;
  return (
    <dl aria-label={t("ledgers")} className="grid grid-cols-2 gap-2">
      {rows.map(([name, value]) => (
        <div className="min-w-0 rounded-tile border border-line px-3 py-2" key={name}>
          <dt className="text-sm text-sub">{t(name)}</dt>
          <dd className="font-bold break-words">{t("ledgerLeft", { amount: value, unit: unitName })}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 残量と、残りの日数と、次に飲む時刻（R-10）。やめた薬はもう減らないので、残量だけを出す。 */
function StockText({
  stock,
  stopped,
  fixedTimeZone,
  unitName,
}: {
  stock: MedicationStock;
  stopped: boolean;
  fixedTimeZone: string | null;
  unitName: string;
}) {
  const t = useTranslations("Stock");
  const timeZone = useTimeZone();
  const format = useFormatter();
  const { amount, automatic, daysLeft, nextDoseAt } = stock;
  if (amount === "0") return <p className="heading text-xl">{t("finished")}</p>;
  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-3">
        <span className="heading text-2xl">{t("left", { amount, unit: unitName })}</span>
        {daysLeft !== null && !stopped && <span className="font-bold">{t("daysLeft", { count: daysLeft })}</span>}
      </p>
      {nextDoseAt && <p>{t("next", { time: format.dateTime(new Date(nextDoseAt), DOSE_TIME) })}</p>}
      {nextDoseAt && fixedTimeZone !== null && fixedTimeZone !== timeZone && (
        <p className="text-sm text-sub">
          {t("originalTime", {
            time: format.dateTime(new Date(nextDoseAt), { ...DOSE_TIME, timeZone: fixedTimeZone }),
          })}
        </p>
      )}
      {!automatic && !stopped && <p className="text-sm text-sub">{t("notAutomatic")}</p>}
    </>
  );
}

/** まだ「飲んだ」を押していない回と、飲むかの答えを待っている回。答えられない人に、あることだけを伝える。 */
function UnansweredText({ stock: { untaken = [], waiting = [] } }: { stock: MedicationStock }) {
  const t = useTranslations();
  const format = useFormatter();
  const [first] = untaken;
  const time = first && format.dateTime(new Date(first.at), DOSE_TIME);
  return (
    <>
      {time && (
        <p className="font-bold">
          {untaken.length === 1 ? t("Missed.single", { time }) : t("Missed.several", { count: untaken.length, time })}
        </p>
      )}
      {waiting.length > 0 && <p className="font-bold">{t("Today.waitingAnswer")}</p>}
    </>
  );
}

/**
 * 薬の残量。数えていない薬では、始めるボタンだけを出す。
 * 権限がなくて残量が届かないときと、未購入の薬では、何も出さない（R-05）。
 * 許可のない操作は出さない。服薬を記録できない人には、まだ答えのない回があることだけを見せる。
 */
export function StockPanel({
  medication,
  unitName,
  can,
  onChanged,
}: {
  medication: Medication;
  can: Prescription["can"];
  unitName: string;
  onChanged: () => void;
}) {
  const t = useTranslations("Stock");
  const tTravel = useTranslations("Travel");
  const [open, setOpen] = useState(false);
  const { stock, stopped, acquired, name, fixedTimeZone = null } = medication;
  const answerable = can.edit.includes("schedule");
  const countable = can.edit.includes("stock");
  if (stock === undefined || !acquired || (!stock && !countable)) return null;
  const missed = answerable && Boolean(stock?.untaken?.length);
  return (
    <section aria-label={t("title", { name })} className="flex flex-col gap-2 border-t border-line pt-3">
      {stock ? (
        <>
          <StockText stock={stock} fixedTimeZone={fixedTimeZone} stopped={Boolean(stopped)} unitName={unitName} />
          {answerable && Boolean(stock.waiting?.length) && (
            <div className={NOTICE}>
              <CloseDoses medication={medication} onChanged={onChanged} stock={stock} unitName={unitName} />
              <p className="text-sm">{tTravel("help")}</p>
            </div>
          )}
          {missed ? (
            // 2 つの残量は、この知らせの中に出す。
            <div className={NOTICE}>
              <MissedDoses
                countable={countable}
                medication={medication}
                onChanged={onChanged}
                stock={stock}
                unitName={unitName}
              />
            </div>
          ) : (
            <LedgerText stock={stock} unitName={unitName} />
          )}
          {!answerable && <UnansweredText stock={stock} />}
        </>
      ) : (
        <p className="text-sm text-sub">{t("startHelp")}</p>
      )}
      {can.manage && stock && stock.amount !== "0" && !stopped && medication.dosage?.kind === "scheduled" && (
        <DosePlaceField medication={medication} onChanged={onChanged} />
      )}
      {countable && <Button onClick={() => setOpen(true)}>{t(stock ? "correct" : "start")}</Button>}
      {open && (
        <StockDialog
          // やめた薬には、次に飲む回がない。予定を変えられない人にも、選ばせない。
          medication={stopped || !answerable ? { ...medication, dosage: null } : medication}
          onChanged={onChanged}
          onClose={() => setOpen(false)}
          unitName={unitName}
        />
      )}
    </section>
  );
}
