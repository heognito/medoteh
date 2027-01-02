import {
  describe,
  getSplitPart,
  isJahisTc,
  JahisTcError,
  joinParts,
  layOutSlips,
  parse,
  type Medication,
  type NotebookRecord,
  type PersonalCategory,
  type SlipItem,
  type WarningCode,
} from "jahis-techo-codec";
import type {
  CodeWarning,
  DecodedMedication,
  DecodedRecord,
  LaidOutItem,
  MedicationCodeCodec,
  OriginalPersonal,
} from "../codec.ts";

/**
 * jahis-techo-codec の知らせと、このアプリの知らせの対応。
 * API の応答に出る名前なので、ライブラリの版を上げても変わらないように、ここで直す。種類が増えれば、型の検査で失敗する。
 */
const WARNINGS: Readonly<Record<WarningCode, CodeWarning>> = {
  newer_version: "other_version",
  unreadable_text: "unreadable_text",
  invalid_value: "bad_value",
  missing_dosage_form: "missing_form",
  missing_unit: "missing_unit",
  unmapped_data: "kept_in_original",
};

/** 個人に関わる項目の種類の対応。{@link WARNINGS} と同じ理由で、ここで直す。 */
const PERSONAL: Readonly<Record<PersonalCategory, OriginalPersonal>> = {
  name: "name",
  birth_date: "birthday",
  sex: "sex",
  address: "address",
  phone: "phone",
  emergency_contact: "emergency",
  body: "body",
  history: "history",
  hospital: "hospital",
  doctor: "doctor",
  pharmacy: "pharmacy",
  pharmacist: "pharmacist",
  note: "note",
};

/**
 * 薬 1 つを、共通の形に直す。
 * 使わない項目（一般名、薬品コード）が API の応答に混ざらないよう、項目を 1 つずつ選ぶ。
 */
const toMedication = (medication: Medication): DecodedMedication => ({
  kind: medication.kind,
  name: medication.name,
  dosageForm: medication.dosageForm,
  doseAmount: medication.doseAmount,
  unit: medication.unit,
  usage: medication.usage,
  days: medication.count,
  takenFrom: medication.takenFrom,
  takenUntil: medication.takenUntil,
});

/** 記録 1 件を、共通の形に直す。`payload` は、ライブラリが記録ごとに分けたものをそのまま使う。 */
const toRecord = ({ medications, warnings, ...record }: NotebookRecord): DecodedRecord => ({
  ...record,
  medications: medications.map(toMedication),
  warnings: warnings.map((code) => WARNINGS[code]),
});

/** シールの項目を、共通の形に直す。 */
const toItems = (items: readonly SlipItem[]): LaidOutItem[] =>
  items.map(({ label, text, date, personal }) => ({
    label,
    text,
    day: date,
    personal: personal && PERSONAL[personal],
  }));

/**
 * JAHIS 電子版お薬手帳データフォーマットの読み取り。
 *
 * 解析は jahis-techo-codec に任せ、ここでは結果をこのアプリの形に直すだけにする。文字コードは仕様書どおり Shift_JIS とする。
 * どの関数も {@link MedicationCodeCodec.detect} を通ったデータだけを受け取るので、規格が違うという例外は起きない。
 * 繰り返しが多すぎるという例外（`too_complex`）は、外から来たデータを初めて読む `decode` だけで起きる。
 * `layOut` が受け取る原文は 1 件の記録だけを持ち、患者の行を記録ごとに繰り返すことがない。
 */
export const jahisCodec: MedicationCodeCodec = {
  id: "jp.jahis.tc",
  detect: isJahisTc,
  partOf: (payload) => getSplitPart(payload),
  join: (payloads) => joinParts(payloads),

  decode(payload) {
    try {
      const { patient, records } = parse(payload);
      return { patient: patient && { name: patient.name, kana: patient.kana }, records: records.map(toRecord) };
    } catch (error) {
      // 細工したデータで起こせるので、不具合（500）にせず、使う側に断らせる。ほかの例外は不具合なので、そのまま投げる。
      if (error instanceof JahisTcError && error.code === "too_complex") return null;
      throw error;
    }
  },

  describe(payload) {
    const { sections, text } = describe(payload);
    return {
      sections: sections.map(({ title, items }) => ({
        title,
        items: items.map(({ label, text, date }) => ({ label, text, day: date })),
      })),
      text,
    };
  },

  layOut(payload) {
    // 保存した原文は 1 件の記録だけを持つので、シールも必ず 1 枚になる。
    const [slip] = layOutSlips(payload);
    if (!slip) throw new Error("原文に記録がない");
    return {
      day: slip.date,
      patient: toItems(slip.patient),
      prescriber: toItems(slip.prescriber),
      groups: slip.groups.map(({ dosageForm, medications, usage, quantity, notes }) => ({
        form: dosageForm,
        medicines: medications.map(({ name, amount, notes }) => ({ name, amount, notes: toItems(notes) })),
        usage,
        quantity,
        notes: toItems(notes),
      })),
      notes: toItems(slip.notes),
      dispenser: toItems(slip.dispenser),
    };
  },
};
