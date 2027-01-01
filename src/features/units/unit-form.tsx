"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { unitSchema, type MedicationUnit, type Unit } from "../../contract/unit.ts";
import { DEFAULT_UNIT_ICON, UNIT_ICONS } from "../../domain/unit.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ChoiceField, DangerButton, ErrorMessage, TextField } from "../ui/controls.tsx";
import { UnitIcon } from "./unit-icon.tsx";

/**
 * 自分の単位を足すか、直すフォーム。
 * @param props.unit 直す単位。省略すると新しく足す
 * @param props.onDone 保存したか、消した後に呼ばれる。保存したときは、その単位を受け取る。終わるまで、フォームを押せないままにする
 */
export function UnitForm({ unit, onDone }: { unit?: Unit; onDone: (saved?: MedicationUnit) => void | Promise<void> }) {
  const t = useTranslations("Units");
  const { pending, error, run } = useAction();
  const [name, setName] = useState(unit?.name ?? "");
  const [icon, setIcon] = useState(unit?.icon ?? DEFAULT_UNIT_ICON);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const input = { name, icon };
      if (unit) {
        await callApi("PUT", `/units/${unit.id}`, input);
        await onDone({ ...unit, ...input });
      } else {
        // 前後の空白を除いた、保存された名前を使う。
        await onDone(unitSchema.parse(await callApi("POST", "/units", input)));
      }
    });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <TextField
        label={t("name")}
        maxLength={20}
        onChange={(event) => setName(event.target.value)}
        required
        value={name}
      />
      <ChoiceField
        columns="grid-cols-4"
        label={t("icon")}
        onChange={setIcon}
        options={UNIT_ICONS.map((value) => ({
          value,
          // 絵だけで選べるので名前は見せないが、読み上げでは伝える。
          label: <span className="sr-only">{t(`icons.${value}`)}</span>,
          sample: <UnitIcon className="size-10" icon={value} />,
        }))}
        value={icon}
      />
      {unit && <p className="text-sm text-sub">{t("editHelp")}</p>}
      <ErrorMessage code={error} />
      <Button disabled={pending} primary type="submit">
        {t("save")}
      </Button>
      {unit && (
        <DangerButton
          disabled={pending}
          onClick={() =>
            run(async () => {
              await callApi("DELETE", `/units/${unit.id}`);
              await onDone();
            })
          }
        >
          {t("delete")}
        </DangerButton>
      )}
    </form>
  );
}
