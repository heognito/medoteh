"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { Overlaps, StatusInput } from "../../contract/prescription.ts";
import { callApi, useAction } from "../api.ts";
import { Button, CheckField, ErrorMessage } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { Dialog } from "../ui/dialog.tsx";
import { NOTICE } from "../ui/styles.ts";

/**
 * 登録した薬と同じ薬を、ほかの記録で今も飲んでいるときに、前の薬をやめるかを聞くダイアログ（R-17c）。
 * @param props.recordId 今登録した記録の ID。やめた薬の切り替え先になる
 * @param props.onClose やめた後か、やめずに閉じたときに呼ばれる
 */
export function OverlapDialog({
  medications,
  recordId,
  onClose,
}: {
  medications: Overlaps["medications"];
  recordId: number;
  onClose: () => void;
}) {
  const t = useTranslations();
  const day = useDayFormat();
  const { pending, error, run } = useAction();
  const [chosen, setChosen] = useState(() => medications.map(({ id }) => id));
  return (
    <Dialog onClose={onClose} title={t("Overlap.title")}>
      <p>{t("Overlap.help")}</p>
      <ul className="flex flex-col gap-2">
        {medications.map(({ id, name, recordedOn, hospital }) => (
          <li key={id}>
            <CheckField
              checked={chosen.includes(id)}
              label={[name, recordedOn ? day.full(recordedOn) : t("Prescriptions.noDate"), hospital]
                .filter(Boolean)
                .join("、")}
              onChange={(event) =>
                setChosen(event.target.checked ? [...chosen, id] : chosen.filter((value) => value !== id))
              }
            />
          </li>
        ))}
      </ul>
      <p className={NOTICE}>{t("Stopping.caution")}</p>
      <ErrorMessage code={error} />
      <div className="flex flex-col gap-3">
        <Button
          disabled={pending || chosen.length === 0}
          onClick={() =>
            run(async () => {
              const body: StatusInput = { status: "stopped", reason: "switched", switchedTo: recordId };
              // 途中で失敗しても、もう一度押せば、残りの薬もやめられる。
              for (const id of chosen) await callApi("PUT", `/medications/${id}/status`, body);
              onClose();
            })
          }
          primary
        >
          {t("Overlap.stop")}
        </Button>
        <Button disabled={pending} onClick={onClose}>
          {t("Overlap.keep")}
        </Button>
      </div>
    </Dialog>
  );
}
