"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import { useState } from "react";
import type { UnscheduledMedication } from "../../contract/today.ts";
import { callApi, useAction } from "../api.ts";
import { DOSE_TIME } from "../stock/first-dose-field.tsx";
import { Button, ErrorMessage, TextField } from "../ui/controls.tsx";
import { NOTICE } from "../ui/styles.ts";

const HOUR_MS = 60 * 60 * 1000;

/** 用法に書いた上限と、あける時間に達していることを伝える。止めはしない（R-18a）。 */
function LimitNotice({ item: { dosage, intake } }: { item: UnscheduledMedication }) {
  const t = useTranslations("Today");
  const format = useFormatter();
  const now = useNow({ updateInterval: 30_000 });
  if (dosage?.kind !== "as_needed" || !intake) return null;
  const { dailyLimit, intervalHours } = dosage;
  const last = intake.lastTakenAt && new Date(intake.lastTakenAt);
  const ready = last && intervalHours !== null ? new Date(last.getTime() + intervalHours * HOUR_MS) : null;
  const notices = [
    dailyLimit !== null && intake.taken.length >= dailyLimit && t("limitReached", { count: dailyLimit }),
    ready && ready > now && t("tooSoon", { hours: intervalHours!, time: format.dateTime(ready, DOSE_TIME) }),
  ].filter(Boolean);
  return notices.length > 0 ? (
    <div className={NOTICE}>
      {notices.map((notice) => (
        <p key={String(notice)}>{notice}</p>
      ))}
    </div>
  ) : null;
}

/**
 * 頓服を飲んだことを記録し、今日の分を取り消す（R-18a）。
 * @param props.item 頓服の薬。`intake` がない薬では、何も出さない
 * @param props.unitName 量に付ける単位の名前
 * @param props.onChanged 記録か取り消しの後に呼ばれる
 */
export function Intake({
  item,
  unitName,
  onChanged,
}: {
  item: UnscheduledMedication;
  unitName: string;
  onChanged: () => void;
}) {
  const t = useTranslations("Today");
  const format = useFormatter();
  const { pending, error, run } = useAction();
  const [entered, setEntered] = useState("");
  const { medication, intake, stock } = item;
  if (!intake) return null;
  const { amount, lastTakenAt, taken } = intake;
  const { name } = medication;
  const timeOf = (at: string) => format.dateTime(new Date(at), { hour: "numeric", minute: "2-digit" });
  return (
    <div className="flex flex-col gap-3">
      {taken.length > 0 ? (
        <ul aria-label={t("takenToday", { name })} className="flex flex-col">
          {taken.map((dose) => (
            <li className="flex min-h-12 items-center gap-3 border-t border-line" key={dose.id}>
              <span className="min-w-0 flex-1 font-bold">
                {t("taken", { time: timeOf(dose.at), amount: dose.amount, unit: unitName })}
              </span>
              {medication.manageable && dose.cancellable && (
                <button
                  aria-label={t("cancelNamed", { time: timeOf(dose.at), name })}
                  className="min-h-12 px-2 font-bold underline underline-offset-4 disabled:opacity-50"
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      await callApi("DELETE", `/doses/${dose.id}`);
                      onChanged();
                    })
                  }
                  type="button"
                >
                  {t("cancel")}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        lastTakenAt && <p>{t("lastTaken", { time: format.dateTime(new Date(lastTakenAt), DOSE_TIME) })}</p>
      )}
      {medication.manageable && <LimitNotice item={item} />}
      {!medication.manageable ? null : stock?.amount === "0" ? (
        <p className="font-bold">{t("finished")}</p>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await callApi("POST", `/medications/${medication.id}/doses`, { amount: amount ?? entered.trim() });
              setEntered("");
              onChanged();
            });
          }}
        >
          {amount === null && (
            <TextField
              inputMode="decimal"
              label={t("amountTaken", { unit: unitName })}
              onChange={(event) => setEntered(event.target.value)}
              // 形式の規則は src/contract/dosage.ts と合わせる。0 は受け付けない。
              pattern="(?=.*[1-9])\d{1,6}(\.\d{1,5})?"
              required
              title={t("amountHint")}
              value={entered}
            />
          )}
          <Button aria-label={t("takeNamed", { name })} disabled={pending} primary type="submit">
            {amount === null ? t("take") : t("takeAmount", { amount, unit: unitName })}
          </Button>
        </form>
      )}
      <ErrorMessage code={error} />
    </div>
  );
}
