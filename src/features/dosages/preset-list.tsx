"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { dosagePresetListSchema } from "../../contract/dosage.ts";
import { MEAL_SLOTS, type TimingIcon as IconName } from "../../domain/timing.ts";
import { useResource } from "../api.ts";
import { useHandbookOwner } from "../sharing/handbooks.tsx";
import { TimingIcon } from "../timings/timing-icon.tsx";
import { ErrorMessage } from "../ui/controls.tsx";
import { toDosageDraft, type DosageDraft } from "./dosage-draft.ts";

/** 初めから用意した用法。押した後に、量や曜日を変えられる。 */
const PROVIDED = [
  { code: "every_meal", times: MEAL_SLOTS, icon: "noon" },
  { code: "morning", times: ["morning"], icon: "morning" },
  { code: "morning_and_evening", times: ["morning", "evening"], icon: "evening" },
  { code: "bedtime", times: ["bedtime"], icon: "bedtime" },
] as const satisfies readonly { code: string; times: DosageDraft["times"]; icon: IconName }[];

/** 用法 1 つのボタン。 */
function PresetButton({ icon, onClick, children }: { icon: IconName; onClick: () => void; children: ReactNode }) {
  return (
    <li className="flex min-w-0">
      <button
        className="flex min-h-12 min-w-0 items-center gap-2 rounded-field border border-field-line bg-field px-3 py-1 text-left font-bold"
        onClick={onClick}
        type="button"
      >
        <TimingIcon className="size-6" icon={icon} />
        <span className="min-w-0 break-words">{children}</span>
      </button>
    </li>
  );
}

/**
 * よく使う用法の一覧。押すと、組み立てる欄にその内容が入る（R-11c）。
 * ほかの人の手帳では、自分で足した時刻を使う用法を出さない。その時刻は、持ち主の設定にないためである。
 * @param props.onSelect 選んだ用法の、組み立てる欄の値を受け取る
 */
export function PresetList({ onSelect }: { onSelect: (changes: Partial<DosageDraft>) => void }) {
  const t = useTranslations("Dosage");
  const { data, error } = useResource("/dosage-presets", dosagePresetListSchema);
  const own = useHandbookOwner() === null;
  const presets = data?.presets.filter(
    ({ dosage }) => own || dosage.kind === "as_needed" || dosage.doses.every(({ timing }) => timing === null),
  );
  return (
    <section aria-label={t("presets")} className="flex flex-col gap-2">
      <h3 className="text-sm font-bold">{t("presets")}</h3>
      <ul className="flex flex-wrap gap-2">
        {presets?.map(({ id, name, icon, dosage }) => (
          <PresetButton icon={icon} key={id} onClick={() => onSelect(toDosageDraft(dosage, dosage.kind, ""))}>
            {name}
          </PresetButton>
        ))}
        {PROVIDED.map(({ code, times, icon }) => (
          <PresetButton
            icon={icon}
            key={code}
            onClick={() =>
              onSelect({
                kind: "scheduled",
                times,
                mealRelation: "after_meal",
                dayRule: "daily",
                weekdays: [],
              })
            }
          >
            {t(`provided.${code}`)}
          </PresetButton>
        ))}
      </ul>
      {/* 読めなくても、用意した用法と、下の欄は使える。 */}
      <ErrorMessage code={error} />
    </section>
  );
}
