"use client";

import { useTranslations } from "next-intl";
import type { Dosage } from "../../contract/dosage.ts";
import type { Timings } from "../../contract/timing.ts";
import { DAY_RULES, SITUATIONS, WEEKDAYS } from "../../domain/dosage.ts";
import { isMealSlot, MEAL_RELATIONS, SLOTS } from "../../domain/timing.ts";
import { TimingIcon } from "../timings/timing-icon.tsx";
import { useSlotName, useTimeFormat } from "../timings/timing-text.ts";
import { Button, ChoiceField, MultiChoiceField, TextField } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import { chosenTimes, keyOf, type DosageDraft } from "./dosage-draft.ts";
import { useWeekdayName } from "./dosage-text.tsx";

/** 用法を組み立てる欄に渡す値。 */
interface EditorProps {
  readonly draft: DosageDraft;
  readonly onChange: (changes: Partial<DosageDraft>) => void;
  /** 量に付ける単位の名前。薬が決まっていなければ `null`。 */
  readonly unitName: string | null;
}

/** 量の入力欄に共通の属性。形式の規則は src/contract/dosage.ts と合わせる。 */
function useAmountRule() {
  const t = useTranslations("Prescriptions");
  return { inputMode: "decimal", pattern: "\\d{1,6}(\\.\\d{1,5})?", title: t("amountHint") } as const;
}

/** 決まった時に飲む用法の欄。 */
function ScheduledFields({
  draft,
  onChange,
  unitName,
  timings,
  onAddTiming,
}: EditorProps & { timings: Timings; onAddTiming?: (() => void) | undefined }) {
  const t = useTranslations("Dosage");
  const tTimings = useTranslations("Timings");
  const slotName = useSlotName();
  const weekdayName = useWeekdayName();
  const format = useTimeFormat();
  const amountRule = useAmountRule();
  const chosen = chosenTimes(draft, timings);
  return (
    <>
      <MultiChoiceField
        columns="grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))]"
        label={t("times")}
        onChange={(times) => onChange({ times })}
        options={[
          ...SLOTS.map((slot) => ({
            value: slot,
            label: tTimings(`slots.${slot}`),
            sample: <TimingIcon className="size-9" icon={slot} />,
          })),
          ...timings.own.map((timing) => ({
            value: keyOf(timing),
            label: <span className="max-w-full break-words">{timing.name}</span>,
            sample: <TimingIcon className="size-9" icon={timing.icon} />,
          })),
        ]}
        values={draft.times}
      />
      {onAddTiming && (
        <Button onClick={onAddTiming}>
          <Icon name="add" />
          {tTimings("add")}
        </Button>
      )}
      {chosen.some(({ slot }) => slot && isMealSlot(slot)) && (
        <ChoiceField
          columns="grid-cols-3"
          label={t("mealRelation")}
          onChange={(value) => onChange({ mealRelation: value === "none" ? null : value })}
          options={[
            ...MEAL_RELATIONS.map((value) => ({ value, label: tTimings(`offsetNames.${value}`) })),
            { value: "none" as const, label: t("noRelation") },
          ]}
          value={draft.mealRelation ?? "none"}
        />
      )}
      {chosen.length > 0 && (
        <>
          <fieldset className="flex min-w-0 flex-col gap-3">
            <legend className="mb-2 text-sm font-bold">
              {unitName === null ? t("dose") : t("doseAmount", { unit: unitName })}
            </legend>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] items-end gap-3">
              {chosen.map(({ key, slot, timing, time, amount }) => (
                <TextField
                  {...amountRule}
                  icon={<TimingIcon className="size-6" icon={slot ?? timing?.icon ?? "clock"} />}
                  key={key}
                  label={`${slot ? slotName(slot, draft.mealRelation) : timing?.name} ${format(time)}`}
                  onChange={(event) => onChange({ amounts: { ...draft.amounts, [key]: event.target.value } })}
                  value={amount}
                />
              ))}
            </div>
          </fieldset>
          <ChoiceField
            label={t("dayRule")}
            onChange={(dayRule) => onChange({ dayRule })}
            options={DAY_RULES.map((value) => ({ value, label: t(`dayRules.${value}`) }))}
            value={draft.dayRule}
          />
          {draft.dayRule === "weekdays" && (
            <MultiChoiceField
              columns="grid-cols-4"
              label={t("weekdays")}
              onChange={(weekdays) => onChange({ weekdays })}
              options={WEEKDAYS.map((value) => ({ value, label: weekdayName(value) }))}
              required
              values={draft.weekdays}
            />
          )}
          {draft.dayRule !== "daily" && <p className="text-sm text-sub">{t("daysHelp")}</p>}
        </>
      )}
    </>
  );
}

/** 頓服の用法の欄。 */
function AsNeededFields({ draft, onChange, unitName }: EditorProps) {
  const t = useTranslations("Dosage");
  const amountRule = useAmountRule();
  return (
    <>
      <MultiChoiceField
        label={t("situation")}
        onChange={(situations) => onChange({ situations })}
        options={SITUATIONS.map((value) => ({ value, label: t(`situations.${value}`) }))}
        values={draft.situations}
      />
      <TextField
        label={t("otherSituation")}
        maxLength={50}
        onChange={(event) => onChange({ otherSituation: event.target.value })}
        value={draft.otherSituation}
      />
      <TextField
        {...amountRule}
        label={unitName === null ? t("dose") : t("doseAmount", { unit: unitName })}
        onChange={(event) => onChange({ amount: event.target.value })}
        value={draft.amount}
      />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] items-end gap-3">
        <TextField
          inputMode="numeric"
          label={t("dailyLimit")}
          max={24}
          min={1}
          onChange={(event) => onChange({ dailyLimit: event.target.value })}
          type="number"
          value={draft.dailyLimit}
        />
        <TextField
          inputMode="numeric"
          label={t("intervalHours")}
          max={72}
          min={1}
          onChange={(event) => onChange({ intervalHours: event.target.value })}
          type="number"
          value={draft.intervalHours}
        />
      </div>
      <p className="text-sm text-sub">{t("asNeededHelp")}</p>
    </>
  );
}

/**
 * 用法を、部品を選んで組み立てる欄（R-11b）。
 * @param props.draft 組み立てている途中の用法
 * @param props.unitName 量に付ける単位の名前。`null` なら付けない
 * @param props.onAddTiming 自分の時刻を足すボタンを押したときに呼ばれる。省略すると、ボタンを出さない
 */
export function DosageEditor({
  draft,
  onChange,
  unitName,
  timings,
  onAddTiming,
}: EditorProps & { timings: Timings; onAddTiming?: (() => void) | undefined }) {
  const t = useTranslations("Dosage");
  const kinds: readonly Dosage["kind"][] = ["scheduled", "as_needed"];
  return (
    <>
      <ChoiceField
        label={t("kind")}
        onChange={(kind) => onChange({ kind })}
        options={kinds.map((value) => ({ value, label: t(`kinds.${value}`) }))}
        value={draft.kind}
      />
      {draft.kind === "scheduled" ? (
        <ScheduledFields
          draft={draft}
          onAddTiming={onAddTiming}
          onChange={onChange}
          timings={timings}
          unitName={unitName}
        />
      ) : (
        <AsNeededFields draft={draft} onChange={onChange} unitName={unitName} />
      )}
    </>
  );
}
