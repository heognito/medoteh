"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { unitListSchema, type MedicationUnit } from "../../contract/unit.ts";
import { UNIT_GROUPS } from "../../domain/unit.ts";
import { useResource } from "../api.ts";
import { Button, LoadingState, PickerField } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { UnitForm } from "./unit-form.tsx";
import { UnitIcon } from "./unit-icon.tsx";
import { useUnitName } from "./unit-name.ts";

/** 単位の一覧。押すとすぐに決まる。 */
function UnitList({ value, onSelect }: { value: MedicationUnit; onSelect: (unit: MedicationUnit) => void }) {
  const t = useTranslations("Units");
  const nameOf = useUnitName();
  const { data, error, reload } = useResource("/units", unitListSchema);
  if (!data) return <LoadingState error={error} reload={reload} />;
  return UNIT_GROUPS.map((group) => {
    const units = data.units.filter((unit) => unit.group === group);
    return (
      units.length > 0 && (
        <section className="flex flex-col gap-2" key={group}>
          <h3 className="text-sm font-bold">{t(`groups.${group}`)}</h3>
          <ul className="grid grid-cols-2 gap-2">
            {units.map((unit) => (
              <li className="flex min-w-0" key={unit.id}>
                <button
                  aria-current={unit.code === value.code && unit.name === value.name}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-field border border-field-line bg-field px-3 py-1 text-left font-bold aria-[current=true]:border-ink aria-[current=true]:bg-extra aria-[current=true]:text-on-extra aria-[current=true]:inset-ring-1 aria-[current=true]:inset-ring-ink"
                  onClick={() => onSelect(unit)}
                  type="button"
                >
                  <UnitIcon icon={unit.icon} />
                  <span className="min-w-0 break-words">{nameOf(unit)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )
    );
  });
}

/**
 * 単位を選ぶ欄。押すと一覧が開き、その中で自分の単位も足せる（R-04）。
 * @param props.unit 今の単位
 */
export function UnitField({ unit, onChange }: { unit: MedicationUnit; onChange: (unit: MedicationUnit) => void }) {
  const t = useTranslations("Units");
  const nameOf = useUnitName();
  const [open, setOpen] = useState<"list" | "form">();
  const close = () => setOpen(undefined);
  /** 選ぶか、足した単位を使い、閉じる。 */
  const select = (selected?: MedicationUnit) => {
    if (selected) onChange(selected);
    close();
  };
  return (
    <>
      <PickerField label={t("title")} onClick={() => setOpen("list")}>
        <UnitIcon className="size-6" icon={unit.icon} />
        <span className="min-w-0 flex-1 break-words">{nameOf(unit)}</span>
      </PickerField>
      {open && (
        <Dialog onClose={close} title={t(open === "form" ? "add" : "title")}>
          {open === "form" ? (
            <UnitForm onDone={select} />
          ) : (
            <>
              <UnitList onSelect={select} value={unit} />
              <Button onClick={() => setOpen("form")}>
                <Icon name="add" />
                {t("add")}
              </Button>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
