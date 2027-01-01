"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactNode } from "react";
import type { Dosage, DosagePreset } from "../../contract/dosage.ts";
import type { TimingIcon as IconName } from "../../domain/timing.ts";
import { callApi, useAction } from "../api.ts";
import { TimingIconField } from "../timings/timing-form.tsx";
import { Button, DangerButton, ErrorMessage, TextField } from "../ui/controls.tsx";

/**
 * 用法に名前とアイコンを付けて保存するフォーム（R-11c）。
 * @param props.preset 直す用法。省略すると新しく足す
 * @param props.dosage 保存する内容。`null` の間は保存できない
 * @param props.onDone 保存したか、消した後に呼ばれる。終わるまで、フォームを押せないままにする
 * @param props.children 内容を組み立てる欄。名前とアイコンの後に置く
 */
export function PresetForm({
  preset,
  dosage,
  onDone,
  children,
}: {
  preset?: DosagePreset;
  dosage: Dosage | null;
  onDone: () => void | Promise<void>;
  children?: ReactNode;
}) {
  const t = useTranslations("Dosage");
  const { pending, error, run } = useAction();
  const [name, setName] = useState(preset?.name ?? "");
  const [icon, setIcon] = useState<IconName>(preset?.icon ?? "morning");

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const [method, path] = preset ? ["PUT", `/dosage-presets/${preset.id}`] : ["POST", "/dosage-presets"];
      await callApi(method!, path!, { name, icon, dosage });
      await onDone();
    });
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit}>
      <TextField
        // 時刻を読んでから出すので、ダイアログを開いたときには選ばれず、閉じるボタンが選ばれたままになる。
        autoFocus
        label={t("name")}
        maxLength={20}
        onChange={(event) => setName(event.target.value)}
        required
        value={name}
      />
      <TimingIconField onChange={setIcon} value={icon} />
      {children}
      <ErrorMessage code={error} />
      <Button disabled={pending || dosage === null} primary type="submit">
        {t("save")}
      </Button>
      {preset && (
        <DangerButton
          disabled={pending}
          onClick={() =>
            run(async () => {
              await callApi("DELETE", `/dosage-presets/${preset.id}`);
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
