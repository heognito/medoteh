import { useTranslations } from "next-intl";
import type { Prescription } from "../../contract/prescription.ts";
import type { Slip, SlipItem } from "../../contract/slip.ts";
import type { PersonalKind } from "../../domain/personal.ts";
import { useDosageWords } from "../dosages/dosage-text.tsx";
import { useUnitName } from "../units/unit-name.ts";

/** 記録の内容から、シールの内容を作る関数を返す（R-60b）。見る権限のない項目は、応答にないので載らない。 */
export function useRecordSlip() {
  const t = useTranslations("Prescriptions");
  const unitName = useUnitName();
  const dosageWords = useDosageWords();
  /** 値があるときだけ、項目を 1 つ作る。 */
  const item = (label: string, text: string | null | undefined, personal: PersonalKind | null): SlipItem[] =>
    text ? [{ label, text, day: null, personal }] : [];
  const dayItem = (label: string, day: string | null): SlipItem[] =>
    day ? [{ label, text: day, day, personal: null }] : [];

  /** 利用者が入れた病気・症状。QR には書かれないので、原文のシールにも書き足す（ADR-0012）。 */
  const conditionItems = ({ conditions = [] }: Prescription): SlipItem[] =>
    item(t("conditions"), conditions.join("、"), "condition");

  return {
    /**
     * QR の原文のシールに、病気・症状を書き足す。
     * @param slip 原文から作ったシール
     */
    addConditions: (slip: Slip, record: Prescription): Slip => ({
      ...slip,
      notes: [...slip.notes, ...conditionItems(record)],
    }),
    /**
     * 記録の内容からシールを作る。
     * @param name 患者の氏名。空なら、書き込める空欄になる
     */
    fromRecord: (record: Prescription, name: string): Slip => ({
      day: record.recordedOn,
      patient: item("", name, "name"),
      prescriber: [
        // 大きく書く日付は調剤日を優先するので、違うときだけ受診日も書く。
        ...dayItem(t("visitedOn"), record.visitedOn === record.recordedOn ? null : record.visitedOn),
        ...item(t("hospital"), record.hospital, "hospital"),
      ],
      groups: record.medications.map((medication) => {
        const unit = unitName(medication.unit);
        const words = medication.dosage && dosageWords(medication.dosage, unit);
        const { doseAmount, days, dosageForm } = medication;
        return {
          form: dosageForm,
          medicines: [
            {
              name: medication.name,
              amount: doseAmount && `${doseAmount}${unit}`,
              notes: [
                ...(medication.kind === "otc" ? item("", t("medicationKinds.otc"), null) : []),
                ...item(t("shop"), medication.shop, "pharmacy"),
                ...dayItem(t("purchasedOn"), medication.purchasedOn),
              ],
            },
          ],
          usage: [words?.doses.join("、"), words?.rule, medication.usage].filter((text) => !!text) as string[],
          quantity: days === null ? null : t(dosageForm === "as_needed" ? "timesValue" : "daysValue", { count: days }),
          notes: [],
        };
      }),
      notes: [...conditionItems(record), ...item(t("note"), record.note, "note")],
      dispenser: item(t("pharmacy"), record.pharmacy, "pharmacy"),
    }),
  };
}
