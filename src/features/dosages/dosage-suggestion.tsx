"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import type { Dosage } from "../../contract/dosage.ts";
import { parseAmount } from "../../domain/amount.ts";
import type { AiResult } from "../ai/use-ai-suggestions.ts";
import { Button } from "../ui/controls.tsx";
import { PANEL } from "../ui/styles.ts";
import { DosageText } from "./dosage-text.tsx";

/** 量の決まっていないところがあるか。 */
const lacksAmount = (dosage: Dosage) =>
  dosage.kind === "scheduled" ? dosage.doses.some(({ amount }) => amount === null) : dosage.amount === null;

/** 同じ用法なら同じ文字列になる値。並びの違いと、「1」と「1.0」のような書き方の違いを除く。 */
function keyOf(dosage: Dosage): string {
  const amountOf = (amount: string | null) => (amount === null ? null : parseAmount(amount));
  if (dosage.kind === "as_needed") {
    const { situations, otherSituation, amount, dailyLimit, intervalHours } = dosage;
    return JSON.stringify([situations.toSorted(), otherSituation, amountOf(amount), dailyLimit, intervalHours]);
  }
  const { mealRelation, doses, dayRule, weekdays } = dosage;
  const times = doses.map(({ slot, amount }) => `${slot} ${amountOf(amount)}`).sort();
  return JSON.stringify([mealRelation, times, dayRule, weekdays.toSorted()]);
}

/** 1 つの候補と、それを使うボタン。 */
function Suggestion({
  from,
  dosage,
  unitName,
  onUse,
}: {
  from: "rule" | "ai";
  dosage: Dosage;
  unitName: string;
  onUse: (dosage: Dosage) => void;
}) {
  const t = useTranslations("Dosage");
  const title = useId();
  return (
    <section aria-labelledby={title} className={PANEL}>
      <h3 className="font-bold" id={title}>
        {t(from === "ai" ? "aiSuggestion" : "suggestion")}
      </h3>
      <DosageText dosage={dosage} unitName={unitName} />
      <p className="text-sm text-sub">{t(from === "ai" ? "aiSuggestionHelp" : "suggestionHelp")}</p>
      {lacksAmount(dosage) && <p className="text-sm font-bold">{t("suggestionLacksAmount")}</p>}
      <Button onClick={() => onUse(dosage)}>{t("useSuggestion")}</Button>
    </section>
  );
}

/** AI の状況を伝える文を作る関数を返す。 */
function useAiStatus() {
  const t = useTranslations("Dosage");
  const tAi = useTranslations("Ai");
  return (rule: Dosage | null, ai: AiResult): string | null => {
    if (ai === "waiting") return t("aiWaiting");
    if (ai === "error") return t("aiFailed");
    const { dosage, failure } = ai;
    if (failure === "wrong_answer") return t("aiUnusable");
    if (failure) return `${t("aiFailed")} ${tAi(`failures.${failure}`)}`;
    if (!dosage) return t("aiNone");
    if (!rule) return null;
    return t(keyOf(rule) === keyOf(dosage) ? "aiSame" : "aiDiffers");
  };
}

/**
 * QR の用法の文から作った候補（R-27、R-28）。外れることがあるので、押すまで用法に入れない（ADR-0011）。
 * 規則と AI の候補が違えば、両方を同じ見た目で並べ、どちらかだけを勧めない。
 * @param props.rule 規則による候補。なければ `null`
 * @param props.ai AI の答え。AI を使わなければ `undefined`
 * @param props.unitName 量に付ける単位の名前
 * @param props.onUse 「この用法を使う」を押したときに、その候補を渡して呼ばれる
 */
export function DosageSuggestions({
  rule,
  ai,
  unitName,
  onUse,
}: {
  rule: Dosage | null;
  ai: AiResult | undefined;
  unitName: string;
  onUse: (dosage: Dosage) => void;
}) {
  const statusOf = useAiStatus();
  const guessed = typeof ai === "object" ? ai.dosage : null;
  const showsAi = guessed !== null && (rule === null || keyOf(rule) !== keyOf(guessed));
  return (
    <>
      {/* 後から変わる文を読み上げられるように、初めから同じ場所に置く。 */}
      {ai && (
        <p className="text-sm font-bold empty:hidden" role="status">
          {statusOf(rule, ai)}
        </p>
      )}
      {rule && <Suggestion dosage={rule} from="rule" onUse={onUse} unitName={unitName} />}
      {showsAi && <Suggestion dosage={guessed} from="ai" onUse={onUse} unitName={unitName} />}
    </>
  );
}
