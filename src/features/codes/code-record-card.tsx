import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { CodeRecord } from "../../contract/code.ts";
import { callApi, useAction } from "../api.ts";
import { doseLabel } from "../prescriptions/prescription-detail.tsx";
import { Button, ErrorMessage } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { NOTICE, PANEL, TEXT_LINK } from "../ui/styles.ts";
import { useUnitName } from "../units/unit-name.ts";
import { useCodeTexts } from "./code-texts.ts";

/** 薬 1 つ分の、読み取った内容。 */
function CodeMedication({ medication }: { medication: CodeRecord["medications"][number] }) {
  const t = useTranslations("Prescriptions");
  const unitName = useUnitName();
  const { usageOf } = useCodeTexts();
  const { dosageForm, doseAmount, unit, days } = medication;
  const amounts = [
    doseAmount && `${t(doseLabel(dosageForm))} ${doseAmount} ${unit ? unitName(unit) : ""}`,
    days && t(dosageForm === "as_needed" ? "timesValue" : "daysValue", { count: days }),
  ].filter(Boolean);
  return (
    <li>
      <p className="font-bold break-words">{medication.name}</p>
      {amounts.length > 0 && <p className="text-sm">{amounts.join("・")}</p>}
      <p className="text-sm break-words text-sub">{usageOf(medication)}</p>
    </li>
  );
}

/**
 * 読み取った記録 1 件。登録する前に、紙の内容と見比べられるように、薬をすべて見せる。
 * @param props.onCheck 「確かめて登録する」を押したときに呼ばれる
 */
export function CodeRecordCard({ record, onCheck }: { record: CodeRecord; onCheck: () => void }) {
  const t = useTranslations("Codes");
  const records = useTranslations("Prescriptions");
  const day = useDayFormat();
  const router = useRouter();
  const { pending, error, run } = useAction();
  const { registered, medications, warnings } = record;
  const date = record.dispensedOn ?? record.visitedOn;
  const title = `${date ? day.full(date) : records("noDate")} ${records(`kinds.${record.kind}`)}`;

  /** 前に登録した記録を、ごみ箱から戻して開く。もう一度登録すると、同じ記録が 2 つになる。 */
  const restore = (id: number) =>
    run(async () => {
      await callApi("POST", `/trash/${id}/restoration`);
      router.replace(`/prescriptions/${id}`);
    });

  return (
    <li className={PANEL}>
      <div>
        <h3 className="text-lg font-bold">{title}</h3>
        {[record.hospital, record.pharmacy].filter(Boolean).map((name) => (
          <p className="text-sm break-words text-sub" key={name}>
            {name}
          </p>
        ))}
      </div>
      <ul className="flex flex-col gap-3">
        {medications.map((medication, index) => (
          <CodeMedication key={index} medication={medication} />
        ))}
      </ul>
      {warnings.length > 0 && !registered && (
        <ul className={NOTICE}>
          {warnings.map((warning) => (
            <li key={warning}>{t(`warnings.${warning}`)}</li>
          ))}
        </ul>
      )}
      <ErrorMessage code={error} />
      {registered && <p className="font-bold">{t(registered.trashed ? "trashed" : "registered")}</p>}
      {registered && !registered.trashed && (
        <Link className={TEXT_LINK} href={`/prescriptions/${registered.id}`}>
          {t("open")}
        </Link>
      )}
      {registered?.trashed && (
        <Button disabled={pending} onClick={() => void restore(registered.id)}>
          {t("restore")}
        </Button>
      )}
      {!registered && medications.length === 0 && <p>{t("noMedications")}</p>}
      {!registered && medications.length > 0 && (
        <Button aria-label={t("checkNamed", { name: title })} onClick={onCheck} primary>
          {t("check")}
        </Button>
      )}
    </li>
  );
}
