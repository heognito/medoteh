import { useTranslations } from "next-intl";
import type { CodeRecord } from "../../contract/code.ts";
import { useDayFormat } from "../ui/dates.ts";

/** メモの長さの上限。src/contract/prescription.ts と合わせる。 */
const MAX_NOTE = 2000;

/** QR の、専用の欄がない項目から、用法とメモに入れる文を作る関数を返す。 */
export function useCodeTexts() {
  const t = useTranslations("Codes");
  const day = useDayFormat();

  /** 用法。市販薬では、飲んでいた期間を書く。 */
  function usageOf({ usage, takenFrom, takenUntil }: CodeRecord["medications"][number]): string {
    if (!takenFrom && !takenUntil) return usage;
    const show = (date: string | null) => (date ? day.full(date) : "");
    return t("takenPeriod", { from: show(takenFrom), until: show(takenUntil) });
  }

  /** メモ。1 つの項目を 1 行に書く。長すぎれば、入るところまでにして、省いたことを書く。 */
  function noteOf({ remarks }: CodeRecord): string {
    const lines = remarks.map(({ kind, medications, text }) => {
      const label = t(`remarks.${kind}`);
      return medications.length > 0
        ? t("remarkFor", { label, medications: medications.join("、"), text })
        : t("remark", { label, text });
    });
    const note = lines.join("\n");
    if (note.length <= MAX_NOTE) return note;
    const cut = t("noteCut");
    return note.slice(0, MAX_NOTE - cut.length) + cut;
  }

  return { usageOf, noteOf };
}
