"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { Prescription } from "../../contract/prescription.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ErrorMessage, TextField } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { FirstDoseField, isAutomatic } from "./first-dose-field.tsx";

/**
 * 今の残量と次に飲む回を入れて、数え始めるか、数え直すダイアログ。
 * @param props.medication 薬の ID、残量、用法。用法が `null` なら、次に飲む回は選ばせない
 */
export function StockDialog({
  medication,
  unitName,
  onClose,
  onChanged,
}: {
  medication: Pick<Prescription["medications"][number], "id" | "stock" | "dosage" | "fixedTimeZone">;
  unitName: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("Stock");
  const { pending, error, run } = useAction();
  const [amount, setAmount] = useState(medication.stock?.amount ?? "");
  const [firstDoseAt, setFirstDoseAt] = useState<string | null>(null);
  return (
    <Dialog onClose={onClose} title={t(medication.stock ? "correct" : "start")}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await callApi("PUT", `/medications/${medication.id}/stock`, { amount: amount.trim(), firstDoseAt });
            onChanged();
            onClose();
          });
        }}
      >
        <TextField
          inputMode="decimal"
          label={t("amountNow", { unit: unitName })}
          onChange={(event) => setAmount(event.target.value)}
          // 形式の規則は src/contract/dosage.ts と合わせる。
          pattern="\d{1,6}(\.\d{1,5})?"
          required
          title={t("amountHint")}
          value={amount}
        />
        {/* 予定を見られない人が、時刻を読もうとして断られないように、選べるときだけ出す。 */}
        {isAutomatic(medication.dosage) && (
          <FirstDoseField
            dosage={medication.dosage}
            fixedTimeZone={medication.fixedTimeZone}
            label={t("nextDose")}
            onChange={setFirstDoseAt}
            // 早く飲んだ回があると、次の回は、今から最初の回とは限らない。
            value={firstDoseAt ?? medication.stock?.nextDoseAt ?? null}
          />
        )}
        {medication.stock?.manualAmount && <p className="text-sm text-sub">{t("correctBoth")}</p>}
        <ErrorMessage code={error} />
        <Button disabled={pending} primary type="submit">
          {t("save")}
        </Button>
      </form>
    </Dialog>
  );
}
