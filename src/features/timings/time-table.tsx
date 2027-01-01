"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { TimingSettingsInput } from "../../contract/timing.ts";
import {
  MEAL_RELATIONS,
  MEAL_SLOTS,
  timeOfSlot,
  type MealRelation,
  type MealSlot,
  isEarlySlot,
  toClockTime,
  type DayEnd,
} from "../../domain/timing.ts";
import { Button } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { TimeField } from "./time-field.tsx";
import { useSlotName, useTimeFormat } from "./timing-text.ts";

/** 表の 1 か所。 */
interface Place {
  readonly slot: MealSlot;
  readonly relation: MealRelation;
}

/**
 * 1 か所の時刻を、計算とは別に決めるダイアログの中身。
 * フォームの中から開くので、決めた値は送信せずに `onDone` へ渡す。
 */
function TimeEditor({
  current,
  calculated,
  overridden,
  dayEnd,
  onDone,
}: {
  current: string;
  /** 生活の時刻から計算した時刻。 */
  calculated: string;
  overridden: boolean;
  /** 1 日の終わり。朝の時刻では渡さない。 */
  dayEnd: DayEnd | undefined;
  /** 決めた時刻。`null` なら、計算した時刻に戻す。 */
  onDone: (time: string | null) => void;
}) {
  const t = useTranslations("Timings");
  const format = useTimeFormat();
  const [time, setTime] = useState(current);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onDone(time);
      }}
    >
      <TimeField dayEnd={dayEnd} label={t("time")} onChange={setTime} value={time} />
      <Button primary type="submit">
        {t("decide")}
      </Button>
      {overridden && <Button onClick={() => onDone(null)}>{t("reset", { time: format(calculated) })}</Button>}
    </form>
  );
}

/**
 * 食事ごとの時刻の表。押すと、その時刻だけを変えられる（R-11）。
 * @param props.settings 入力中の設定
 * @param props.onChange 個別に決めた時刻の、新しい一覧を受け取る
 */
export function TimeTable({
  settings,
  onChange,
}: {
  settings: TimingSettingsInput;
  onChange: (overrides: TimingSettingsInput["overrides"]) => void;
}) {
  const t = useTranslations("Timings");
  const nameOf = useSlotName();
  const format = useTimeFormat();
  const [editing, setEditing] = useState<Place>();
  /** 1 か所を除いた、個別に決めた時刻。 */
  const without = ({ slot, relation }: Place) =>
    settings.overrides.filter((item) => item.slot !== slot || item.relation !== relation);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="heading text-xl">{t("table")}</h2>
      <p className="text-sm text-sub">{t("tableHelp")}</p>
      <table className="w-full table-fixed text-center">
        <thead>
          <tr>
            <td />
            {MEAL_SLOTS.map((slot) => (
              <th className="text-sm" key={slot} scope="col">
                {t(`slots.${slot}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {MEAL_RELATIONS.map((relation) => (
            <tr className="border-t border-line" key={relation}>
              <th className="text-left text-sm" scope="row">
                {t(`offsetNames.${relation}`)}
              </th>
              {MEAL_SLOTS.map((slot) => {
                // 生活の時刻を消した入力の途中では、計算できない。
                if (!settings.times[slot]) return <td key={slot}>-</td>;
                const overridden = without({ slot, relation }).length < settings.overrides.length;
                const time = format(timeOfSlot(settings, slot, relation));
                return (
                  <td className="p-0.5" key={slot}>
                    <button
                      aria-label={t(overridden ? "overriddenTime" : "calculatedTime", {
                        name: nameOf(slot, relation),
                        time,
                      })}
                      className="min-h-12 w-full rounded-field font-bold underline underline-offset-4 aria-[current=true]:bg-extra aria-[current=true]:text-on-extra"
                      aria-current={overridden}
                      onClick={() => setEditing({ slot, relation })}
                      type="button"
                    >
                      {time}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <Dialog onClose={() => setEditing(undefined)} title={nameOf(editing.slot, editing.relation)}>
          <TimeEditor
            calculated={timeOfSlot({ ...settings, overrides: [] }, editing.slot, editing.relation)}
            dayEnd={isEarlySlot(editing.slot) ? undefined : settings.dayEnd}
            current={toClockTime(timeOfSlot(settings, editing.slot, editing.relation))}
            onDone={(time) => {
              onChange([...without(editing), ...(time ? [{ ...editing, time }] : [])]);
              setEditing(undefined);
            }}
            overridden={without(editing).length < settings.overrides.length}
          />
        </Dialog>
      )}
    </section>
  );
}
