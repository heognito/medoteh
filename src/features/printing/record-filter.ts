import type { Prescription } from "../../contract/prescription.ts";
import { isAsNeeded } from "../../domain/dosage.ts";
import { SLOTS } from "../../domain/timing.ts";

/** 絞り込みに使う、飲む時間帯。頓服も選べるようにする。 */
export const FILTER_SLOTS = [...SLOTS, "as_needed"] as const;

/** 記録の絞り込み。空の文字列は、その項目で絞らないことを表す。 */
export interface RecordFilter {
  readonly condition: string;
  readonly hospital: string;
  readonly pharmacy: string;
  readonly slot: "" | (typeof FILTER_SLOTS)[number];
  /** 記録の日付の範囲。両端を含む。 */
  readonly fromDay: string;
  readonly toDay: string;
}

/** 何も絞らない状態。 */
export const NO_FILTER: RecordFilter = {
  condition: "",
  hospital: "",
  pharmacy: "",
  slot: "",
  fromDay: "",
  toDay: "",
};

/** 薬局と、市販薬を買った店。 */
const shopsOf = ({ pharmacy, medications }: Prescription) => [pharmacy, ...medications.map(({ shop }) => shop)];

/** 記録に出てくる名前を、絞り込みの選択肢にする。 */
export function filterOptions(records: readonly Prescription[]) {
  const unique = (names: readonly (string | null)[]) => [...new Set(names.filter((name) => name !== null))].sort();
  return {
    condition: unique(records.flatMap(({ conditions = [] }) => conditions)),
    hospital: unique(records.map(({ hospital }) => hospital)),
    pharmacy: unique(records.flatMap(shopsOf)),
  };
}

/** 薬を、選んだ時間帯に飲むか。文だけの用法からは、時間帯を推し量らない。 */
function isTakenAt({ dosageForm, dosage }: Prescription["medications"][number], slot: RecordFilter["slot"]): boolean {
  if (slot === "as_needed") return isAsNeeded(dosageForm, dosage);
  return dosage?.kind === "scheduled" && dosage.doses.some((dose) => dose.slot === slot);
}

/** 記録が、絞り込みのすべてに当てはまるか。日付のない記録は、日付で絞ると外す。 */
export function matches(record: Prescription, filter: RecordFilter): boolean {
  const { condition, hospital, pharmacy, slot, fromDay, toDay } = filter;
  const { recordedOn } = record;
  return (
    (!condition || (record.conditions ?? []).includes(condition)) &&
    (!hospital || record.hospital === hospital) &&
    (!pharmacy || shopsOf(record).includes(pharmacy)) &&
    (!slot || record.medications.some((medication) => isTakenAt(medication, slot))) &&
    (!fromDay || (recordedOn !== null && recordedOn >= fromDay)) &&
    (!toDay || (recordedOn !== null && recordedOn <= toDay))
  );
}
