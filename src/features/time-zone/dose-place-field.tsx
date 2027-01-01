"use client";

import { useLocale, useTimeZone, useTranslations } from "next-intl";
import type { Prescription } from "../../contract/prescription.ts";
import { DEFAULT_TIME_ZONE } from "../../domain/time-zone.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage, SelectField } from "../ui/controls.tsx";
import { nameOfZone } from "./time-zone-field.tsx";

/**
 * 薬を、今いる場所の時刻で飲むか、元の場所の時刻のまま飲むかを選ぶ欄（R-52d、ADR-0015）。選ぶとすぐに保存する。
 * 固定する場所は、今の場所と、その前にいた場所から選ぶ。着いてから気づいても、元の時刻に戻せるようにするためである。
 * @param props.onChanged 画面を読み直す関数
 */
export function DosePlaceField({
  medication: { id, fixedTimeZone = null },
  onChanged,
}: {
  medication: Pick<Prescription["medications"][number], "id" | "fixedTimeZone">;
  onChanged: () => void;
}) {
  const t = useTranslations("Travel");
  const locale = useLocale();
  const current = useTimeZone() ?? DEFAULT_TIME_ZONE;
  const { previous } = useSession().user.timeZone;
  const { pending, error, run } = useAction();
  // もう移った後では、選んである場所が、今の場所でも前の場所でもないことがある。
  const places = [...new Set([current, previous, fixedTimeZone])].filter((name) => name !== null);
  return (
    <>
      <SelectField
        disabled={pending}
        label={t("place")}
        onChange={(event) => {
          const timeZone = event.target.value || null;
          void run(async () => {
            await callApi("PUT", `/medications/${id}/time-zone`, { timeZone });
            onChanged();
          });
        }}
        value={fixedTimeZone ?? ""}
      >
        <option value="">{t("local")}</option>
        {places.map((name) => (
          <option key={name} value={name}>
            {t("fixed", { place: nameOfZone(name, locale) })}
          </option>
        ))}
      </SelectField>
      {fixedTimeZone !== null && <p className="text-sm text-sub">{t("fixedHelp")}</p>}
      <ErrorMessage code={error} />
    </>
  );
}
