"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { trashSchema, type Trash } from "../../contract/prescription.ts";
import { callApi, useAction, useResource } from "../api.ts";
import { Button, CheckField, DangerButton, ErrorMessage, LoadingState } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { PageHeader } from "../ui/page-header.tsx";
import { COLUMNS, PANEL, SUMMARY } from "../ui/styles.ts";

/** ごみ箱の記録 1 件。完全に消すボタンは、誤って押さないよう、確認の欄に印を付けるまで押せない。 */
function TrashedRecord({ record, onChanged }: { record: Trash["records"][number]; onChanged: () => void }) {
  const t = useTranslations("Trash");
  const records = useTranslations("Prescriptions");
  const day = useDayFormat();
  const { pending, error, run } = useAction();
  const [confirmed, setConfirmed] = useState(false);
  const name = record.medications.join("、");
  const send = (method: string, path: string) =>
    run(async () => {
      await callApi(method, `/trash/${record.id}${path}`);
      onChanged();
    });
  return (
    <li className={PANEL}>
      <div>
        <p className="text-sm text-sub">
          {record.recordedOn ? day.full(record.recordedOn) : records("noDate")} {records(`kinds.${record.kind}`)}{" "}
          {record.hospital}
        </p>
        <h2 className="text-lg font-bold break-words">{name}</h2>
        <p className="text-sm">{t("purgeAt", { at: new Date(record.purgeAt) })}</p>
      </div>
      <ErrorMessage code={error} />
      <Button aria-label={t("restoreNamed", { name })} disabled={pending} onClick={() => send("POST", "/restoration")}>
        {t("restore")}
      </Button>
      <details>
        <summary className={SUMMARY}>{t("purge")}</summary>
        <div className="flex flex-col gap-3">
          <p className="text-sm">{t("purgeHelp")}</p>
          <CheckField
            checked={confirmed}
            label={t("purgeConfirm")}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <DangerButton
            aria-label={t("purgeNamed", { name })}
            disabled={pending || !confirmed}
            onClick={() => send("DELETE", "")}
          >
            {t("purge")}
          </DangerButton>
        </div>
      </details>
    </li>
  );
}

/** ごみ箱の一覧。記録を元に戻すか、期限を待たずに完全に消せる（R-45）。 */
export function TrashList() {
  const t = useTranslations("Trash");
  const { data, error, reload } = useResource("/trash", trashSchema);
  return (
    <>
      <PageHeader backTo="/prescriptions" title={t("title")} />
      <p>{t("help")}</p>
      {!data && <LoadingState error={error} reload={reload} />}
      {data?.records.length === 0 && <p>{t("empty")}</p>}
      <ul className={COLUMNS} data-columns>
        {data?.records.map((record) => (
          <TrashedRecord key={record.id} onChanged={reload} record={record} />
        ))}
      </ul>
    </>
  );
}
