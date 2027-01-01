"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { Prescription } from "../../contract/prescription.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ErrorMessage } from "../ui/controls.tsx";
import { isTaking } from "./medication-status.tsx";
import { StopDialog } from "./stop-dialog.tsx";

/**
 * 処方の薬の服用を、まとめてやめるボタンと、再開するボタン（R-17、R-17a）。
 * 対象の薬が 1 つだけなら、薬のボタンで足りるので出さない。
 * @param props.onChanged 画面を読み直す関数
 */
export function RecordStatus({ record, onChanged }: { record: Prescription; onChanged: () => void }) {
  const t = useTranslations("Stopping");
  const { pending, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const path = `/prescriptions/${record.id}/status`;
  const taking = record.medications.filter(isTaking).length;
  const together = record.medications.filter(({ stopped }) => stopped?.together).length;
  return (
    <>
      <ErrorMessage code={error} />
      {together > 1 && (
        <Button
          disabled={pending}
          onClick={() =>
            run(async () => {
              await callApi("PUT", path, { status: "taking" });
              onChanged();
            })
          }
        >
          {t("resumeAll", { count: together })}
        </Button>
      )}
      {taking > 1 && <Button onClick={() => setOpen(true)}>{t("stopAll")}</Button>}
      {open && (
        <StopDialog
          onChanged={onChanged}
          onClose={() => setOpen(false)}
          owner={record.owner}
          path={path}
          recordId={record.id}
          title={t("stopAll")}
        />
      )}
    </>
  );
}
