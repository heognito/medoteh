"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import type { Prescription } from "../../contract/prescription.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ErrorMessage } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { TEXT_LINK } from "../ui/styles.ts";
import { StopDialog } from "./stop-dialog.tsx";

type Medication = Prescription["medications"][number];

/** 今飲んでいる薬か。残量を数えていない薬と、飲み終わった薬は、やめるものがない。 */
export const isTaking = ({ stock, stopped }: Medication): boolean =>
  Boolean(stock) && stock?.amount !== "0" && !stopped;

/** やめた日と理由と、切り替え先の記録へのリンク。 */
function StoppedText({ stopped }: { stopped: NonNullable<Medication["stopped"]> }) {
  const t = useTranslations();
  const format = useFormatter();
  const day = useDayFormat();
  const { at, reason, switchedTo } = stopped;
  return (
    <>
      <p className="font-bold">{t("Stopping.stopped")}</p>
      <p>
        {t("Stopping.since", {
          date: format.dateTime(new Date(at), { dateStyle: "long" }),
          reason: t(`Stopping.reasons.${reason}`),
        })}
      </p>
      {switchedTo && (
        <Link className={`${TEXT_LINK} max-w-full`} href={`/prescriptions/${switchedTo.id}`}>
          <span className="min-w-0 break-words">
            {t("Stopping.switchedTo", {
              date: switchedTo.recordedOn ? day.full(switchedTo.recordedOn) : t("Prescriptions.noDate"),
              names: switchedTo.medications.join("、"),
            })}
          </span>
        </Link>
      )}
    </>
  );
}

/**
 * 薬 1 つの服用をやめるボタンか、やめた記録と再開のボタン（R-17、R-17a）。
 * 飲んでいない薬と、予定を見る権限がなくて状態が届かない薬では、何も出さない。
 * @param props.owner 手帳の持ち主の ID。自分の記録では `null`
 * @param props.manageable やめることと再開することができるか。できなければ、やめた記録だけを見せる
 * @param props.onChanged 画面を読み直す関数
 */
export function MedicationStatus({
  medication,
  recordId,
  owner,
  manageable,
  onChanged,
}: {
  medication: Medication;
  recordId: number;
  owner: number | null;
  manageable: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("Stopping");
  const { pending, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const { id, name, stopped } = medication;
  const path = `/medications/${id}/status`;
  if (stopped) {
    return (
      <section
        aria-label={t("title", { name })}
        className="flex flex-col gap-2 rounded-tile border border-field-line bg-extra p-3 text-on-extra"
      >
        <StoppedText stopped={stopped} />
        <ErrorMessage code={error} />
        {manageable && (
          <button
            aria-label={t("resumeNamed", { name })}
            className="flex min-h-12 items-center justify-center rounded-button border-2 border-current px-3 py-3 font-bold disabled:opacity-50"
            disabled={pending}
            onClick={() =>
              run(async () => {
                await callApi("PUT", path, { status: "taking" });
                onChanged();
              })
            }
            type="button"
          >
            {t("resume")}
          </button>
        )}
      </section>
    );
  }
  if (!manageable || !isTaking(medication)) return null;
  return (
    <>
      <Button aria-label={t("stopNamed", { name })} onClick={() => setOpen(true)}>
        {t("stop")}
      </Button>
      {open && (
        <StopDialog
          onChanged={onChanged}
          onClose={() => setOpen(false)}
          owner={owner}
          path={path}
          recordId={recordId}
          title={t("stopTitle", { name })}
        />
      )}
    </>
  );
}
