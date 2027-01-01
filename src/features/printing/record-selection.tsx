import { useTranslations } from "next-intl";
import { useState } from "react";
import type { Prescription } from "../../contract/prescription.ts";
import { Button, CheckField, SelectField, TextField } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { COLUMNS, PANEL } from "../ui/styles.ts";
import { FILTER_SLOTS, filterOptions, matches, NO_FILTER, type RecordFilter } from "./record-filter.ts";

/**
 * 印刷する記録を、絞り込みながら選ぶ（R-60a）。
 * @param props.selected 選んでいる記録の ID。絞り込みで見えなくなっても残る
 */
export function RecordSelection({
  records,
  selected,
  onChange,
  onNext,
}: {
  records: readonly Prescription[];
  selected: ReadonlySet<number>;
  onChange: (selected: ReadonlySet<number>) => void;
  onNext: () => void;
}) {
  const t = useTranslations();
  const day = useDayFormat();
  const [filter, setFilter] = useState(NO_FILTER);
  const change = (changes: Partial<RecordFilter>) => setFilter({ ...filter, ...changes });
  const options = filterOptions(records);
  const shown = records.filter((record) => matches(record, filter));
  const hidden = selected.size - shown.filter(({ id }) => selected.has(id)).length;

  /** 選択肢が 1 つもない項目は、欄ごと出さない。 */
  const nameField = (name: keyof typeof options, label: string) =>
    options[name].length > 0 && (
      <SelectField label={label} onChange={(event) => change({ [name]: event.target.value })} value={filter[name]}>
        <option value="">{t("Print.all")}</option>
        {options[name].map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </SelectField>
    );
  const dayField = (name: "fromDay" | "toDay") => (
    <TextField
      label={t(`Print.${name}`)}
      onChange={(event) => change({ [name]: event.target.value })}
      type="date"
      value={filter[name]}
    />
  );
  return (
    <>
      <p>{t("Print.selectHelp")}</p>
      <section aria-label={t("Print.filter")} className={PANEL}>
        <h2 className="text-lg font-bold">{t("Print.filter")}</h2>
        <div className={COLUMNS} data-columns>
          {nameField("condition", t("Print.condition"))}
          {nameField("hospital", t("Print.place"))}
          {nameField("pharmacy", t("Print.pharmacy"))}
          <SelectField
            label={t("Print.slot")}
            onChange={(event) => change({ slot: event.target.value as RecordFilter["slot"] })}
            value={filter.slot}
          >
            <option value="">{t("Print.all")}</option>
            {FILTER_SLOTS.map((slot) => (
              <option key={slot} value={slot}>
                {slot === "as_needed" ? t("Print.asNeeded") : t(`Timings.slots.${slot}`)}
              </option>
            ))}
          </SelectField>
          <div className="flex gap-3">
            {dayField("fromDay")}
            {dayField("toDay")}
          </div>
        </div>
        {filter.slot && <p className="text-sm">{t("Print.slotHelp")}</p>}
        {filter !== NO_FILTER && <Button onClick={() => setFilter(NO_FILTER)}>{t("Print.clear")}</Button>}
      </section>
      <section className="flex flex-col gap-3">
        <p className="font-bold" role="status">
          {shown.length > 0 ? t("Print.shown", { count: shown.length }) : t("Print.none")}
        </p>
        {shown.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => onChange(new Set([...selected, ...shown.map(({ id }) => id)]))}>
              {t("Print.selectShown")}
            </Button>
            <Button
              onClick={() => onChange(new Set([...selected].filter((id) => !shown.some((record) => record.id === id))))}
            >
              {t("Print.unselectShown")}
            </Button>
          </div>
        )}
        <ul className={COLUMNS}>
          {shown.map(({ id, recordedOn, hospital, conditions = [], medications }) => (
            <li className="border-t border-line py-1" key={id}>
              <CheckField
                checked={selected.has(id)}
                label={t("Print.recordName", {
                  date: recordedOn ? day.full(recordedOn) : t("Prescriptions.noDate"),
                  names: medications.map(({ name }) => name).join("、"),
                })}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? new Set([...selected, id])
                      : new Set([...selected].filter((one) => one !== id)),
                  )
                }
              />
              <p className="pl-9 text-sm break-words text-sub">
                {[hospital, ...conditions].filter(Boolean).join("、")}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <div className="flex flex-col gap-2">
        <p className="text-center font-bold" role="status">
          {hidden > 0
            ? t("Print.hiddenSelected", { count: selected.size, hidden })
            : t("Print.selected", { count: selected.size })}
        </p>
        <Button disabled={selected.size === 0} onClick={onNext} primary>
          {t("Print.next")}
        </Button>
      </div>
    </>
  );
}
