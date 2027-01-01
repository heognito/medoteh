"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import type { TakenDoses, TodayDose } from "../../contract/today.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ErrorMessage } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";

/**
 * 予定された回の「飲んだ」を、記録し、取り消す操作（R-13、R-13a）。
 * @param onChanged 画面を読み直す関数。予定が変わって失敗したときも、今の予定を見せるために呼ぶ
 */
export function useTaking(onChanged: () => void) {
  const { pending, error, run } = useAction();
  const send = (...request: Parameters<typeof callApi>) =>
    run(async () => {
      try {
        await callApi(...request);
      } finally {
        onChanged();
      }
    });
  return {
    pending,
    error,
    take: (doses: readonly TodayDose[]) => {
      const body: TakenDoses = {
        doses: doses.map(({ medication, key, at }) => ({ medicationId: medication.id, key, at })),
      };
      return send("POST", "/doses", body);
    },
    cancel: (id: number) => send("DELETE", `/doses/${id}`),
  };
}

/** {@link useTaking} が返す操作。 */
type Taking = ReturnType<typeof useTaking>;

/** 薬 1 つの「飲んだ」ボタンか、記録した内容と「取り消す」。
 * 手動の管理が OFF なら、飲むかを確かめる回と、「飲まない」と答えた回のほかには、何も出さない。
 */
export function DoseTaking({ dose, taking }: { dose: TodayDose; taking: Taking }) {
  const t = useTranslations("Today");
  const format = useFormatter();
  const now = useNow();
  const { medication, at, takable, waiting, taken, skipped } = dose;
  const { name } = medication;
  if (!medication.manageable && (takable || waiting)) {
    // 押せない人にも、まだ飲んでいないかもしれないことを伝える。時刻の前の回は、押していなくて当たり前なので黙っておく。
    return new Date(at) <= now ? <p className="font-bold">{t(waiting ? "waitingAnswer" : "notTaken")}</p> : null;
  }
  if (takable || waiting) {
    return (
      <>
        {waiting && <p className="font-bold">{t("waiting")}</p>}
        {takable && (
          <Button aria-label={t("takeNamed", { name })} disabled={taking.pending} onClick={() => taking.take([dose])}>
            {t("take")}
          </Button>
        )}
      </>
    );
  }
  const record = taken ?? skipped;
  if (!record) return null;
  const time = taken && format.dateTime(new Date(taken.at), { hour: "numeric", minute: "2-digit" });
  return (
    <div className="flex min-h-12 items-center gap-3">
      <span className="flex min-w-0 flex-1 items-center gap-1 font-bold">
        {time && <Icon name="check" />}
        {time ? t("takenAt", { time }) : t(new Date(at) <= now ? "skipped" : "willSkip")}
      </span>
      {medication.manageable && record.cancellable && (
        <button
          aria-label={time ? t("cancelNamed", { time, name }) : t("cancelSkipped", { name })}
          className="min-h-12 px-2 font-bold underline underline-offset-4 disabled:opacity-50"
          disabled={taking.pending}
          onClick={() => taking.cancel(record.id)}
          type="button"
        >
          {t("cancel")}
        </button>
      )}
    </div>
  );
}

/** 同じ時刻の薬のうち、まだ押していないものをまとめて記録するボタン。1 つ以下なら、何も出さない。飲むかを確かめる回は、1 つずつ答えてもらう。 */
export function TakeTogether({ doses, taking }: { doses: readonly TodayDose[]; taking: Taking }) {
  const t = useTranslations("Today");
  const left = doses.filter(({ medication, takable, waiting }) => medication.manageable && takable && !waiting);
  return (
    <>
      {left.length > 1 && (
        <Button disabled={taking.pending} onClick={() => taking.take(left)} primary>
          {t("takeTogether", { count: left.length })}
        </Button>
      )}
      <ErrorMessage code={taking.error} />
    </>
  );
}
