"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import type { MedicationStock } from "../../contract/prescription.ts";
import type { DoseAnswers } from "../../contract/today.ts";
import { formatAmount, parseAmount } from "../../domain/amount.ts";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage } from "../ui/controls.tsx";
import { ANSWER, ANSWERS } from "../ui/styles.ts";
import { DOSE_TIME } from "./first-dose-field.tsx";
import { StockDialog } from "./stock-dialog.tsx";

/**
 * 「飲んだ」を押し忘れた回を知らせ、飲んだかどうかを答えてもらう（R-14 から R-14c）。
 * 押し忘れた回がなければ、何も出さない。`NOTICE` の枠の中に置く。
 * @param props.countable 残量を数え直せるか。できなければ、そのボタンを出さない
 * @param props.unitName 量に付ける単位の名前
 * @param props.onChanged 画面を読み直す関数。失敗したときも、今の状態を見せるために呼ぶ
 */
export function MissedDoses({
  medication: { id, name },
  countable,
  stock,
  unitName,
  onChanged,
}: {
  medication: { readonly id: number; readonly name: string };
  countable: boolean;
  stock: MedicationStock;
  unitName: string;
  onChanged: () => void;
}) {
  const t = useTranslations("Missed");
  const format = useFormatter();
  const { pending, error, run } = useAction();
  const [counting, setCounting] = useState(false);
  const { amount, manualAmount, untaken = [] } = stock;
  const [first] = untaken;
  if (!first || manualAmount === null) return null;

  const difference = formatAmount(untaken.reduce((sum, dose) => sum + parseAmount(dose.amount), 0));
  const amounts = { automatic: amount, manual: manualAmount, difference };
  const timeOf = (at: string) => format.dateTime(new Date(at), DOSE_TIME);
  /** 回に答えるボタンの組。`target` は、何についてのボタンかを読み上げで区別するための名前。 */
  const answers = (doses: typeof untaken, labels: "one" | "all", target: string, more?: ReactNode) => (
    <div className={ANSWERS}>
      {(["taken", "skipped"] as const).map((answer) => (
        <button
          aria-label={t("named", { name: target, action: t(`${labels}.${answer}`) })}
          className={ANSWER}
          disabled={pending}
          key={answer}
          onClick={() =>
            run(async () => {
              const body: DoseAnswers = { answer, doses: doses.map((dose) => dose.id) };
              try {
                await callApi("PUT", `/medications/${id}/doses`, body);
              } finally {
                onChanged();
              }
            })
          }
          type="button"
        >
          {t(`${labels}.${answer}`)}
        </button>
      ))}
      {more}
    </div>
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="font-bold">
        {untaken.length === 1
          ? t("single", { time: timeOf(first.at) })
          : t("several", { count: untaken.length, time: timeOf(first.at) })}
      </p>
      <dl aria-label={t("amounts", { name })} className="flex flex-wrap gap-x-5 gap-y-1">
        {(["automatic", "manual", "difference"] as const).map((key) => (
          <div className="flex gap-2" key={key}>
            <dt>{t(key)}</dt>
            <dd className="font-bold">{t("amount", { amount: amounts[key], unit: unitName })}</dd>
          </div>
        ))}
      </dl>
      {answers(
        untaken,
        untaken.length === 1 ? "one" : "all",
        name,
        countable && (
          <button
            aria-label={t("named", { name, action: t("count") })}
            className={`${ANSWER} col-span-full`}
            disabled={pending}
            onClick={() => setCounting(true)}
            type="button"
          >
            {t("count")}
          </button>
        ),
      )}
      {untaken.length > 1 && (
        <details>
          <summary className="flex min-h-12 cursor-pointer items-center font-bold underline underline-offset-4">
            {t("each")}
          </summary>
          <ul aria-label={t("doses", { name })} className="flex flex-col gap-3 pt-2">
            {untaken.map((dose) => (
              <li className="flex flex-col gap-2" key={dose.id}>
                <span className="font-bold">
                  {t("dose", { time: timeOf(dose.at), amount: dose.amount, unit: unitName })}
                </span>
                {answers([dose], "one", `${name} ${timeOf(dose.at)}`)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <ErrorMessage code={error} />
      {counting && (
        // 用法を渡さないと、次に飲む回は選ばせず、今の予定を続ける。
        <StockDialog
          medication={{ id, stock, dosage: null }}
          onChanged={onChanged}
          onClose={() => setCounting(false)}
          unitName={unitName}
        />
      )}
    </div>
  );
}
