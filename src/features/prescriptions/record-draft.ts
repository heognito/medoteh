import type { CodeRecord } from "../../contract/code.ts";
import type { Dosage } from "../../contract/dosage.ts";
import type { Editable, Prescription, PrescriptionInput } from "../../contract/prescription.ts";
import type { MedicationUnit } from "../../contract/unit.ts";
import { calculateTotal, formatAmount } from "../../domain/amount.ts";
import { dosageKindOf, resolveDose } from "../../domain/dosage.ts";
import { SHARE_ITEMS } from "../../domain/sharing.ts";
import type { AiResult } from "../ai/use-ai-suggestions.ts";

type MedicationInput = PrescriptionInput["medications"][number];

/** 入力中の薬。数の欄は、書きかけの値も持てるように文字列にする。 */
export interface MedicationDraft {
  /** 並びが変わっても、React が欄を取り違えないための番号。 */
  readonly key: string;
  readonly id: number | null;
  readonly kind: MedicationInput["kind"];
  readonly name: string;
  readonly dosageForm: MedicationInput["dosageForm"];
  readonly doseAmount: string;
  /** 1 日量か 1 回量を直接入れるか。用法を文だけで登録した薬で、前の値を直せるようにする。 */
  readonly entersDose: boolean;
  readonly unit: MedicationUnit;
  readonly dosage: Dosage | null;
  readonly usage: string;
  /** QR の用法の文から作った候補（R-27）。利用者が選ぶまで `dosage` に入れない。 */
  readonly suggestedDosage: Dosage | null;
  /** QR の記録の、何番目の薬か。AI の答えと結び付ける。QR の薬でないか、元の値から変えた薬では `null` とし、AI の候補を出さない。 */
  readonly codeIndex: number | null;
  readonly days: string;
  readonly totalOverride: string;
  readonly acquired: boolean;
  /** 残量を数え始めるかを、これから決める薬か。すでに購入済の薬は、記録の画面で始める。 */
  readonly startsStock: boolean;
  /** 残量を数えるか。利用者がまだ選んでいなければ `null` とし、記録の日付から決める。 */
  readonly tracks: boolean | null;
  /** 初めに数える回の時点。`null` なら、次の回とする。 */
  readonly firstDoseAt: string | null;
  readonly shop: string;
  readonly purchasedOn: string;
  readonly paidYen: string;
}

/** 入力中の記録。 */
export interface Draft {
  readonly kind: PrescriptionInput["kind"];
  readonly visitedOn: string;
  readonly dispensedOn: string;
  readonly hospital: string;
  readonly pharmacy: string;
  readonly conditions: readonly string[];
  readonly hospitalPaidYen: string;
  readonly pharmacyPaidYen: string;
  readonly note: string;
  readonly medications: readonly MedicationDraft[];
}

let draftCount = 0;

/** 空の薬を作る。登録するのは受け取った後が多いので、購入済みを初期値にする。 */
export const emptyMedication = (): MedicationDraft => ({
  key: `new-${(draftCount += 1)}`,
  id: null,
  kind: "prescription",
  name: "",
  dosageForm: "internal",
  doseAmount: "",
  entersDose: false,
  unit: { code: "tablet", name: null, icon: "tablet" },
  dosage: null,
  usage: "",
  suggestedDosage: null,
  codeIndex: null,
  days: "",
  totalOverride: "",
  acquired: true,
  startsStock: true,
  tracks: null,
  firstDoseAt: null,
  shop: "",
  purchasedOn: "",
  paidYen: "",
});

/** 用量を、用法から計算するか。 */
export const isCalculated = ({ dosage, dosageForm }: Pick<MedicationDraft, "dosage" | "dosageForm">) =>
  dosage !== null && dosageKindOf(dosageForm) !== null;

/** 用量の欄を出すか。1 日量と 1 回量は用法から決まるので、全量を表す剤形のほかでは出さない。 */
export const showsDose = (draft: MedicationDraft) =>
  dosageKindOf(draft.dosageForm) === null || (draft.entersDose && draft.dosage === null);

/** 元の値から作った候補を、規則のものも AI のものも出さないようにする変更。まだ届いていない答えも使わない。 */
export const WITHOUT_SUGGESTIONS = { suggestedDosage: null, codeIndex: null } as const;

/** 剤形を変える。用量の意味が合わなくなる用法と、元の剤形から作った候補は、取り除く。 */
export const changeForm = ({ dosage }: MedicationDraft, dosageForm: MedicationDraft["dosageForm"]) => {
  const kind = dosageKindOf(dosageForm);
  return { dosageForm, ...WITHOUT_SUGGESTIONS, ...(dosage && kind && dosage.kind !== kind && { dosage: null }) };
};

/** 用法を変える。頓服には屯服の剤形を、決まった時に飲む用法には内服の剤形を合わせる。 */
export const changeDosage = (
  { dosageForm }: MedicationDraft,
  usage: Pick<MedicationDraft, "dosage" | "usage">,
): Partial<MedicationDraft> => {
  const kind = dosageKindOf(dosageForm);
  // 前の用法で選んだ回は、新しい用法にはないことがある。
  const changes = { ...usage, firstDoseAt: null };
  if (!usage.dosage || !kind || usage.dosage.kind === kind) return changes;
  return { ...changes, dosageForm: usage.dosage.kind === "as_needed" ? "as_needed" : "internal" };
};

/**
 * 見せる候補。用法を決めた薬では出さない。用法を消せば、また出る。
 * @param results QR の薬の番号ごとの、AI の答え
 * @returns `rule` は規則による候補、`ai` は AI の答え
 */
export function suggestionsOf(
  { dosage, suggestedDosage, codeIndex }: MedicationDraft,
  results: ReadonlyMap<number, AiResult> | undefined,
): { rule: Dosage | null; ai: AiResult | undefined } {
  if (dosage !== null) return { rule: null, ai: undefined };
  return { rule: suggestedDosage, ai: codeIndex === null ? undefined : results?.get(codeIndex) };
}

/** 薬を 1 つ足す。自己購入ではまとめて買うことが多いので、直前の薬の店と購入日を引き継ぐ。 */
export function addMedication({ kind, medications }: Draft): MedicationDraft[] {
  const { shop = "", purchasedOn = "" } = (kind === "self_purchase" && medications.at(-1)) || {};
  return [...medications, { ...emptyMedication(), shop, purchasedOn }];
}

/** 登録済みの記録を、入力中の形に直す。渡されなければ空の記録を作る。 */
export function toDraft(record: Prescription | undefined): Draft {
  return {
    kind: record?.kind ?? "visit",
    visitedOn: record?.visitedOn ?? "",
    dispensedOn: record?.dispensedOn ?? "",
    hospital: record?.hospital ?? "",
    pharmacy: record?.pharmacy ?? "",
    conditions: record?.conditions?.length ? record.conditions : [""],
    hospitalPaidYen: record?.payments?.hospitalYen?.toString() ?? "",
    pharmacyPaidYen: record?.payments?.pharmacyYen?.toString() ?? "",
    note: record?.note ?? "",
    medications: record?.medications.map((medication) => ({
      key: String(medication.id),
      id: medication.id,
      kind: medication.kind,
      name: medication.name,
      dosageForm: medication.dosageForm,
      // 用法から計算した量は、剤形を変えたときに、全量として残さない。
      doseAmount: (!isCalculated(medication) && medication.doseAmount) || "",
      entersDose: medication.dosage === null && medication.doseAmount !== null,
      unit: medication.unit,
      dosage: medication.dosage,
      usage: medication.usage,
      // 登録済みの薬には、候補を出さない（ADR-0011）。
      ...WITHOUT_SUGGESTIONS,
      days: medication.days?.toString() ?? "",
      totalOverride: medication.totalOverride ?? "",
      acquired: medication.acquired,
      startsStock: !medication.acquired,
      tracks: null,
      firstDoseAt: null,
      shop: medication.shop ?? "",
      purchasedOn: medication.purchasedOn ?? "",
      paidYen: medication.paidYen?.toString() ?? "",
    })) ?? [emptyMedication()],
  };
}

/** 1 日のミリ秒。 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** 単位が書かれていない薬に使う単位。錠剤などと決めつけない。 */
const UNKNOWN_UNIT: MedicationUnit = { code: "piece", name: null, icon: "piece" };

/**
 * QR から読んだ記録を、入力中の形に直す。用法は文のまま入れ、候補を使うか、自分で組み立てるかは利用者が決める。
 * @param texts 専用の欄がない項目から作った文。`usageOf` は用法、`note` はメモに入れる
 */
export function toCodeDraft(
  record: CodeRecord,
  texts: { readonly usageOf: (medication: CodeRecord["medications"][number]) => string; readonly note: string },
): Draft {
  return {
    ...toDraft(undefined),
    kind: record.kind,
    visitedOn: record.visitedOn ?? "",
    dispensedOn: record.dispensedOn ?? "",
    hospital: record.hospital ?? "",
    pharmacy: record.pharmacy ?? "",
    note: texts.note,
    medications: record.medications.map((medication, index) => ({
      ...emptyMedication(),
      kind: medication.kind,
      name: medication.name,
      dosageForm: medication.dosageForm,
      doseAmount: medication.doseAmount ?? "",
      entersDose: medication.doseAmount !== null,
      unit: medication.unit ?? UNKNOWN_UNIT,
      usage: texts.usageOf(medication),
      suggestedDosage: medication.suggestedDosage,
      codeIndex: index,
      days: medication.days?.toString() ?? "",
      // 服用を終えた日が過ぎた薬は、購入日が書かれていないので `isTracked` では外せない。
      // 時差で 1 日早く外さないように、`isTracked` と同じ余裕を置く。
      tracks: medication.takenUntil && Date.parse(medication.takenUntil) + 2 * DAY_MS <= Date.now() ? false : null,
    })),
  };
}

/** 日数を入れていない薬を、飲み終わったとみなすまでの日数。 */
const UNKNOWN_DAYS = 30;

/**
 * 残量を数えるか。利用者が選んでいなければ、飲み終わっているはずの昔の記録だけを外す。
 * 外さないと、昔の薬の残量が、登録した日から減り始める。
 */
export function isTracked(
  record: Pick<Draft, "kind" | "visitedOn" | "dispensedOn">,
  medication: MedicationDraft,
): boolean {
  if (medication.tracks !== null) return medication.tracks;
  const visit = record.kind === "visit" ? record.dispensedOn || record.visitedOn : "";
  const start = medication.purchasedOn || visit;
  if (!start) return true;
  const { dosage } = medication;
  // 日数は飲む日の数なので、毎日は飲まない薬では、その分だけ長く続く。
  const rule = dosage?.kind === "scheduled" ? dosage.dayRule : "daily";
  const interval = rule === "weekdays" && dosage?.kind === "scheduled" ? 7 / dosage.weekdays.length : 1;
  const days = (Number(medication.days) || UNKNOWN_DAYS) * (rule === "every_other_day" ? 2 : interval);
  return Date.parse(start) + (days + 1) * DAY_MS > Date.now();
}

const textOrNull = (value: string) => value.trim() || null;
const integerOrNull = (value: string) => (value.trim() ? Number(value) : null);

/** 用法から計算した用量。計算できなければ null。 */
const calculatedDose = ({ dosageForm, dosage }: MedicationDraft) => {
  const dose = resolveDose(dosageForm, dosage, null);
  return dose === null ? null : formatAmount(dose);
};

/** 自分の記録の権限。 */
export const FULL: Editable = { edit: [...SHARE_ITEMS], manage: true };

/**
 * 入力中の記録を、API の入力に直す。選んだ種類の画面に出していない項目は、残っていても送らない。
 * @param can 編集できる項目。できない項目は、今の値が残るように省く
 */
export function toInput(draft: Draft, can: Editable = FULL): PrescriptionInput {
  const visit = draft.kind === "visit";
  const [conditions, payments, note] = (["conditions", "payments", "note"] as const).map((item) =>
    can.edit.includes(item),
  );
  return {
    kind: draft.kind,
    visitedOn: visit ? textOrNull(draft.visitedOn) : null,
    dispensedOn: visit ? textOrNull(draft.dispensedOn) : null,
    hospital: visit ? textOrNull(draft.hospital) : null,
    pharmacy: visit ? textOrNull(draft.pharmacy) : null,
    ...(conditions && { conditions: draft.conditions.map((name) => name.trim()).filter(Boolean) }),
    ...(payments && {
      hospitalPaidYen: visit ? integerOrNull(draft.hospitalPaidYen) : null,
      pharmacyPaidYen: visit ? integerOrNull(draft.pharmacyPaidYen) : null,
    }),
    ...(note && { note: draft.note }),
    medications: draft.medications.map((medication) => {
      const otc = !visit || medication.kind === "otc";
      return {
        id: medication.id,
        kind: otc ? "otc" : "prescription",
        name: medication.name,
        dosageForm: medication.dosageForm,
        doseAmount: showsDose(medication) ? textOrNull(medication.doseAmount) : calculatedDose(medication),
        unit: medication.unit,
        dosage: medication.dosage,
        usage: medication.usage,
        days: integerOrNull(medication.days),
        totalOverride: textOrNull(medication.totalOverride),
        // 購入済にできない人が足す薬は、未購入とする。直す薬では、今の状態のまま送る。
        acquired: medication.acquired && (can.manage || medication.id !== null),
        shop: otc ? textOrNull(medication.shop) : null,
        purchasedOn: otc ? textOrNull(medication.purchasedOn) : null,
        ...(payments && { paidYen: otc ? integerOrNull(medication.paidYen) : null }),
        tracking: can.manage && isTracked(draft, medication) ? { firstDoseAt: medication.firstDoseAt } : null,
      };
    }),
  };
}

/** 総量が分かるか。分からない薬の残量は、数え始められない。 */
export const hasTotal = (draft: MedicationDraft): boolean => {
  if (draft.totalOverride.trim()) return true;
  const entered = showsDose(draft) ? draft.doseAmount.trim() : calculatedDose(draft);
  // ここでは分かるかどうかだけを調べるので、値の形式は問わない。
  return Boolean(entered) && calculateTotal(draft.dosageForm, 1, integerOrNull(draft.days)) !== null;
};
