"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import type { MedicationStock } from "../../contract/prescription.ts";
import type { WaitingAnswer } from "../../contract/today.ts";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage } from "../ui/controls.tsx";
import { ANSWER, ANSWERS } from "../ui/styles.ts";
import { DOSE_TIME } from "./first-dose-field.tsx";

const MINUTE_MS = 60_000;

/** ボタンの文言を、時刻の前と後で変えるために、今の時刻を読み直す間隔（ミリ秒）。 */
const CLOCK_INTERVAL = 30_000;

/**
 * タイムゾーンが変わって前の回と近すぎる回を、飲むかどうか答えてもらう（R-52d）。
 * 聞く回がなければ、何も出さない。`NOTICE` の枠の中に置く。
 * @param props.unitName 量に付ける単位の名前
 * @param props.onChanged 画面を読み直す関数。失敗したときも、今の状態を見せるために呼ぶ
 */
export function CloseDoses({
  medication: { name },
  stock,
  unitName,
  onChanged,
}: {
  medication: { readonly name: string };
  stock: MedicationStock;
  unitName: string;
  onChanged: () => void;
}) {
  const t = useTranslations("Travel");
  const format = useFormatter();
  const now = useNow({ updateInterval: CLOCK_INTERVAL });
  const { pending, error, run } = useAction();
  const timeOf = (at: string) => format.dateTime(new Date(at), DOSE_TIME);
  /** 前の回からの間隔。1 時間に満たなければ、分で見せる。 */
  const gapOf = (at: string, previousAt: string) => {
    const minutes = Math.round((Date.parse(at) - Date.parse(previousAt)) / MINUTE_MS);
    return minutes < 60 ? t("minutes", { count: minutes }) : t("hours", { count: Math.round(minutes / 60) });
  };
  return (
    <>
      {stock.waiting?.map(({ id, at, previousAt, amount }) => (
        <div className="flex min-w-0 flex-col gap-2" key={id}>
          <p className="font-bold">{t("dose", { time: timeOf(at), amount, unit: unitName })}</p>
          <p>{t("gap", { previous: timeOf(previousAt), gap: gapOf(at, previousAt) })}</p>
          <div className={ANSWERS}>
            {(["take", "skip"] as const).map((answer) => {
              const label = t(`${new Date(at) <= now ? "past" : "coming"}.${answer}`);
              return (
                <button
                  aria-label={t("named", { name, time: timeOf(at), action: label })}
                  className={ANSWER}
                  disabled={pending}
                  key={answer}
                  onClick={() =>
                    run(async () => {
                      const body: WaitingAnswer = { answer };
                      try {
                        await callApi("PUT", `/doses/${id}`, body);
                      } finally {
                        onChanged();
                      }
                    })
                  }
                  type="button"
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <ErrorMessage code={error} />
    </>
  );
}
