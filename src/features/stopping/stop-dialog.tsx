"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { prescriptionListSchema, type StatusInput } from "../../contract/prescription.ts";
import { STOP_REASONS, type StopReason } from "../../domain/stopping.ts";
import { callApi, useAction, useResource } from "../api.ts";
import { handbookPath } from "../sharing/handbooks.tsx";
import { Button, ChoiceField, ErrorMessage, SelectField } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { Dialog } from "../ui/dialog.tsx";
import { NOTICE } from "../ui/styles.ts";

/** 切り替え先の記録を選ぶ欄。ほかの記録がなければ、何も出さない。 */
function TargetField({
  owner,
  recordId,
  value,
  onChange,
}: {
  owner: number | null;
  recordId: number;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const t = useTranslations();
  const day = useDayFormat();
  const { data, error } = useResource(handbookPath(owner, "/prescriptions"), prescriptionListSchema);
  const records = data?.prescriptions.filter(({ id }) => id !== recordId) ?? [];
  if (records.length === 0) return <ErrorMessage code={error} />;
  return (
    <SelectField
      label={t("Stopping.target")}
      onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
      value={value ?? ""}
    >
      <option value="">{t("Stopping.noTarget")}</option>
      {records.map(({ id, recordedOn, medications }) => (
        <option key={id} value={id}>
          {t("Stopping.record", {
            date: recordedOn ? day.full(recordedOn) : t("Prescriptions.noDate"),
            names: medications.map(({ name }) => name).join("、"),
          })}
        </option>
      ))}
    </SelectField>
  );
}

/**
 * 服用をやめる理由を選び、確かめるダイアログ（R-17）。
 * @param props.path 送り先。`/api/v1` の後ろの部分
 * @param props.owner 手帳の持ち主の ID。切り替え先は、同じ人の手帳から選ぶ。自分の手帳なら `null`
 * @param props.recordId 薬の記録の ID。切り替え先の候補から外す
 * @param props.onChanged やめた後に、画面を読み直す関数
 */
export function StopDialog({
  title,
  path,
  owner,
  recordId,
  onClose,
  onChanged,
}: {
  title: string;
  path: string;
  owner: number | null;
  recordId: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("Stopping");
  const { pending, error, run } = useAction();
  const [reason, setReason] = useState<StopReason>("switched");
  const [target, setTarget] = useState<number | null>(null);
  return (
    <Dialog onClose={onClose} title={title}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const switchedTo = reason === "switched" ? target : null;
            const body: StatusInput = { status: "stopped", reason, switchedTo };
            await callApi("PUT", path, body);
            onChanged();
            onClose();
          });
        }}
      >
        <p className={NOTICE}>{t("caution")}</p>
        <ChoiceField
          label={t("reason")}
          onChange={setReason}
          options={STOP_REASONS.map((value) => ({ value, label: t(`reasons.${value}`) }))}
          value={reason}
        />
        {reason === "switched" && <TargetField onChange={setTarget} owner={owner} recordId={recordId} value={target} />}
        <p className="text-sm text-sub">{t("help")}</p>
        <ErrorMessage code={error} />
        <Button disabled={pending} primary type="submit">
          {t("confirm")}
        </Button>
      </form>
    </Dialog>
  );
}
