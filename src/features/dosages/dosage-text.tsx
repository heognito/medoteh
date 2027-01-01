"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { Dosage } from "../../contract/dosage.ts";
import { WEEKDAYS } from "../../domain/dosage.ts";
import { TimingIcon } from "../timings/timing-icon.tsx";
import { useSlotName } from "../timings/timing-text.ts";
import { useDayFormat } from "../ui/dates.ts";

/** 曜日の短い名前を返す関数を作る。例: 月 */
export function useWeekdayName() {
  const day = useDayFormat();
  // 2024 年 1 月 1 日は月曜日なので、並びの番号がそのまま日付になる。
  return (weekday: (typeof WEEKDAYS)[number]) => day.weekday(`2024-01-0${WEEKDAYS.indexOf(weekday) + 1}`);
}

/** 朝、夕、必要なときの薬を、色でも見分けられるようにする（ADR-0020）。 */
const COLORS = {
  morning: "bg-morning text-on-morning",
  evening: "bg-evening text-on-evening",
  extra: "bg-extra text-on-extra",
} as const;

/** 絵と文を入れた、色付きの札。 */
function Chip({
  icon,
  color,
  children,
}: {
  icon: Parameters<typeof TimingIcon>[0]["icon"];
  color: keyof typeof COLORS;
  children: ReactNode;
}) {
  return (
    <span className={`flex min-w-0 items-center gap-2 rounded-field py-1 pr-3 pl-1.5 font-bold ${COLORS[color]}`}>
      {/* 札と絵の色が近いテーマでも見えるように、地の色を敷く。 */}
      <span className="shrink-0 rounded-full bg-ground p-1">
        <TimingIcon className="size-5" icon={icon} />
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

/**
 * 組み立てた用法を文にする関数を返す。画面の札と、印刷するシールの両方で使う。
 * @returns `doses` は、決まった時に飲む薬では時刻ごと、頓服では 1 つの文になる。`rule` は飲む日か、回数の決まりで、なければ `null`
 */
export function useDosageWords() {
  const t = useTranslations("Dosage");
  const format = useFormatter();
  const slotName = useSlotName();
  const weekdayName = useWeekdayName();
  return (dosage: Dosage, unitName: string | null): { doses: string[]; rule: string | null } => {
    const amountText = (amount: string | null) =>
      amount && unitName !== null ? t("amount", { amount, unit: unitName }) : amount;
    const join = (...texts: (string | null | undefined)[]) => texts.filter(Boolean).join(" ");
    if (dosage.kind === "as_needed") {
      const { situations, otherSituation, amount, dailyLimit, intervalHours } = dosage;
      const reasons = [
        ...situations.map((code) => t(`situations.${code}`)),
        ...(otherSituation ? [otherSituation] : []),
      ];
      const limits = [
        dailyLimit !== null && t("upTo", { count: dailyLimit }),
        intervalHours !== null && t("apart", { hours: intervalHours }),
      ].filter((text) => text !== false);
      const when = reasons.length > 0 ? format.list(reasons, { type: "disjunction" }) : t("kinds.as_needed");
      return {
        doses: [join(when, amountText(amount))],
        rule: limits.length > 0 ? format.list(limits, { type: "conjunction" }) : null,
      };
    }
    const { doses, mealRelation, dayRule, weekdays } = dosage;
    // 保存された順によらず、月曜日から並べる。
    const days = WEEKDAYS.filter((weekday) => weekdays.includes(weekday)).map(weekdayName);
    return {
      doses: doses.map(({ slot, timing, amount }) =>
        join(slot ? slotName(slot, mealRelation) : timing?.name, amountText(amount)),
      ),
      rule:
        dayRule === "daily"
          ? null
          : dayRule === "weekdays"
            ? t("onWeekdays", { days: format.list(days, { type: "conjunction" }) })
            : t(`dayRules.${dayRule}`),
    };
  };
}

/**
 * 組み立てた用法を、短い札と文で見せる。ボタンの中にも置けるように、`span` だけで作る。
 * @param props.unitName 量に付ける単位の名前。`null` なら付けない
 */
export function DosageText({ dosage, unitName }: { dosage: Dosage; unitName: string | null }) {
  const { doses, rule } = useDosageWords()(dosage, unitName);
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="flex flex-wrap gap-2">
        {dosage.kind === "as_needed" ? (
          <Chip color="extra" icon="as_needed">
            {doses[0]}
          </Chip>
        ) : (
          dosage.doses.map(({ slot, timing }, index) => (
            <Chip
              color={slot === "evening" || slot === "bedtime" ? "evening" : "morning"}
              icon={slot ?? timing?.icon ?? "clock"}
              key={slot ?? timing?.id}
            >
              {doses[index]}
            </Chip>
          ))
        )}
      </span>
      {rule && <span className="text-sm">{rule}</span>}
    </span>
  );
}
