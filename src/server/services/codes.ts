import { createHash } from "node:crypto";
import type {
  CodePart,
  DecodedMedication,
  DecodedRecord,
  LaidOutOriginal,
  MedicationCodeCodec,
} from "../../codecs/codec.ts";
import { codecOf, findCodec } from "../../codecs/index.ts";
import {
  MAX_CODES,
  type CodeImportInput,
  type CodeOriginal,
  type CodeProgress,
  type CodeReading,
  type CodeRecord,
} from "../../contract/code.ts";
import type { Prescription } from "../../contract/prescription.ts";
import type { Slip } from "../../contract/slip.ts";
import { DEFAULT_UNIT_ICON } from "../../domain/unit.ts";
import { guessDosage } from "../../domain/usage-guess.ts";
import type { AiMedication } from "../ai/prompt.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { findCodeSource, findRecordsByDigest, insertCodeSource } from "../repositories/code-sources.ts";
import { findOwnUnitByName, findSharedUnit } from "../repositories/units.ts";
import { sharedUnitCodeOf } from "../shared-unit-names.ts";
import { canViewOriginal } from "./access.ts";
import { addPrescription } from "./prescriptions.ts";

/** 1 件の記録として扱える数の上限。薬の数は、記録の入力（`prescriptionInputSchema`）と合わせる。 */
const MAX_MEDICATIONS = 100;
const MAX_REMARKS = 200;

/** 読み取った記録と、その規格と患者。 */
interface ReadRecord {
  readonly codec: string;
  readonly patient: { readonly name: string; readonly kana: string } | null;
  readonly record: DecodedRecord;
  /** 原文のハッシュ。 */
  readonly digest: string;
}

/** お薬手帳の QR の中身と、分かれたものなら、その位置。 */
interface Piece {
  readonly codec: MedicationCodeCodec;
  readonly payload: Uint8Array;
  readonly part: CodePart | null;
}

/**
 * 分かれた QR の 1 組をつなぐ。順番に関係なく受け取る（R-23）。
 * @returns 揃っていれば `whole`、まだなら `progress`
 * @throws {AppError} 位置が正しくないか多すぎれば `split_code`、同じ番号で中身が違えば `mixed_codes`
 */
function joinParts(pieces: readonly Piece[]): { whole: Piece } | { progress: CodeProgress } {
  const { codec, part } = pieces[0]!;
  const { total } = part!;
  const isValid = ({ part }: Piece) => Number.isInteger(part!.number) && part!.number >= 1 && part!.number <= total;
  if (!Number.isInteger(total) || total > MAX_CODES || !pieces.every(isValid)) throw new AppError("split_code");
  const ordered = pieces.toSorted((a, b) => a.part!.number - b.part!.number);
  const read = ordered.map(({ part }) => part!.number);
  if (new Set(read).size < read.length) throw new AppError("mixed_codes");
  if (read.length < total) return { progress: { total, read } };
  return { whole: { codec, payload: codec.join(ordered.map(({ payload }) => payload)), part: null } };
}

/**
 * QR の中身を読む。同じ入力なら、いつも同じ順で返す。
 * @param codes Base64 の中身。お薬手帳ではない QR が混ざっていてもよい
 * @returns 分かれた QR が揃っていなければ、`records` を空にして `progress` を返す。
 *   途中までの内容は、薬と用法が離れて誤った記録になるので、読めても返さない
 * @throws {AppError} お薬手帳の QR が 1 つもなければ `unknown_code`、つなげられなければ `split_code`、
 *   揃っていない組と、ほかの QR が混ざっていれば `mixed_codes`、大きすぎれば `invalid_request`
 */
function readCodes(codes: readonly string[]): { records: ReadRecord[]; progress: CodeProgress | null } {
  // 同じ QR が 2 度写っていても、1 度だけ読む。
  const pieces = [...new Set(codes)].flatMap((code): Piece[] => {
    const payload = new Uint8Array(Buffer.from(code, "base64"));
    const codec = findCodec(payload);
    return codec ? [{ codec, payload, part: codec.partOf(payload) }] : [];
  });
  const sets = Map.groupBy(pieces, ({ codec, part }) => part && JSON.stringify([codec.id, part.id, part.total]));
  const joined = [...sets].flatMap(([key, set]) => (key === null ? set.map((whole) => ({ whole })) : [joinParts(set)]));
  const wholes = joined.flatMap((one) => ("whole" in one ? [one.whole] : []));
  if (wholes.length < joined.length) {
    const [only] = joined;
    if (joined.length > 1 || !only || !("progress" in only)) throw new AppError("mixed_codes");
    return { records: [], progress: only.progress };
  }
  const records = wholes.flatMap(({ codec, payload }) => {
    const decoded = codec.decode(payload);
    if (!decoded) throw new AppError("invalid_request");
    const { patient, records } = decoded;
    return records.map((record) => ({
      codec: codec.id,
      patient: patient?.name ? patient : null,
      record,
      digest: createHash("sha256").update(record.payload).digest("hex"),
    }));
  });
  if (records.length === 0) throw new AppError("unknown_code");
  const isTooLarge = ({ record: { medications, remarks } }: ReadRecord) =>
    medications.length > MAX_MEDICATIONS || remarks.length > MAX_REMARKS;
  if (records.some(isTooLarge)) throw new AppError("invalid_request");
  return { records, progress: null };
}

/** 単位の名前を、画面で選ばれた単位と同じ形に直す。一覧にない名前は、登録するときに利用者の単位として足す。 */
function presentUnit(db: Executor, userId: number, name: string | null): CodeRecord["medications"][number]["unit"] {
  if (name === null) return null;
  const code = sharedUnitCodeOf(name);
  if (code) return { code, name: null, icon: findSharedUnit(db, code).icon };
  return { code: null, name, icon: findOwnUnitByName(db, userId, name)?.icon ?? DEFAULT_UNIT_ICON };
}

/** 読み取った薬を応答の形に直す。 */
const presentMedication = (db: Executor, userId: number, medication: DecodedMedication) => ({
  ...medication,
  usage: medication.usage.join(" "),
  unit: presentUnit(db, userId, medication.unit),
  suggestedDosage: guessDosage({
    form: medication.dosageForm,
    usage: medication.usage,
    dose: medication.doseAmount,
    unit: medication.unit,
  }),
});

/** 氏名の、全角と半角と、空白の入れ方の違いを除く。 */
const nameKey = (name: string) => name.normalize("NFKC").replace(/\s/g, "").toLowerCase();

/** 患者が手帳の持ち主と同じ人か。外字を含む氏名は、カナで書かれることがある（表 3-10）ので、カナとも比べる。 */
const isHolder = (holder: string, { name, kana }: NonNullable<ReadRecord["patient"]>) =>
  [name, kana].map(nameKey).includes(nameKey(holder));

/**
 * QR の中身を読んで返す。確かめて登録するまで、何も保存しない。
 * 読んだだけで残すと、間違えて読んだ家族の情報が、利用者の知らないうちに残る（ADR-0010）。
 * 分かれた QR が揃っていなければ、どこまで読めたかだけを返す。
 * @throws {AppError} `unknown_code`、`split_code`、`mixed_codes`、`invalid_request`
 */
export function readCodeRecords(
  { id: userId, holderName }: { id: number; holderName: string | null },
  codes: readonly string[],
): CodeReading {
  const db = getDatabase();
  const { records: read, progress } = readCodes(codes);
  const registered = findRecordsByDigest(
    db,
    userId,
    read.map(({ digest }) => digest),
  );
  const presentRegistered = (digest: string) => {
    const found = registered.get(digest);
    return found ? { id: found.id, trashed: found.deletedAt !== null } : null;
  };
  return {
    progress,
    records: read.map(({ patient, record, digest }) => ({
      // 原文を応答に入れないよう、返す項目を 1 つずつ選ぶ。
      patient: patient && { name: patient.name, isHolder: holderName === null ? null : isHolder(holderName, patient) },
      kind: record.kind,
      visitedOn: record.visitedOn,
      dispensedOn: record.dispensedOn,
      hospital: record.hospital,
      pharmacy: record.pharmacy,
      medications: record.medications.map((medication) => presentMedication(db, userId, medication)),
      remarks: record.remarks.map((remark) => ({ ...remark, medications: [...remark.medications] })),
      warnings: [...record.warnings],
      registered: presentRegistered(digest),
    })),
  };
}

/**
 * QR から、AI に渡してよい、薬 1 つ分の情報だけを取り出す（R-28d）。
 * @param record {@link readCodeRecords} の `records` の、何番目か
 * @param index その記録の薬の、何番目か
 * @throws {AppError} 分かれた QR が揃っていなければ `split_code`、その薬がなければ `invalid_request`。
 *   ほかに、{@link readCodeRecords} と同じもの
 */
export function readCodeMedication(codes: readonly string[], record: number, index: number): AiMedication {
  const { records, progress } = readCodes(codes);
  if (progress) throw new AppError("split_code");
  const read = records[record]?.record;
  const medication = read?.medications[index];
  if (!read || !medication) throw new AppError("invalid_request");
  const { kind, name, dosageForm: form, doseAmount: dose, unit, days, usage } = medication;
  // 記録全体への備考や、医師の名前は渡さない。
  const isOwnNote = (remark: DecodedRecord["remarks"][number]) =>
    remark.kind === "caution" && remark.medications.includes(name);
  const notes = read.remarks.filter(isOwnNote).map(({ text }) => text);
  return { kind, name, form, dose, unit, days, usage, notes };
}

/**
 * QR から読んだ記録を、利用者が確かめた内容で登録し、原文を残す（R-24）。
 * 原文は画面が送ったものをそのまま信じず、もう一度読んで、その記録の部分だけを保存する。
 * @throws {AppError} 分かれた QR が揃っていなければ `split_code`、同じ内容を登録済みなら `already_imported`。ごみ箱にある間も登録させず、元に戻してもらう。
 *   ほかに、{@link readCodeRecords} と記録の登録と同じもの
 */
export function importCodeRecord(
  userId: number,
  { codes, record: index, prescription }: CodeImportInput,
): Prescription {
  const { records, progress } = readCodes(codes);
  if (progress) throw new AppError("split_code");
  const read = records[index];
  if (!read) throw new AppError("invalid_request");
  const { codec, digest, record } = read;
  return getDatabase().transaction(
    (tx) => {
      if (findRecordsByDigest(tx, userId, [digest]).size > 0) throw new AppError("already_imported");
      const saved = addPrescription(tx, userId, prescription);
      insertCodeSource(tx, {
        prescriptionId: saved.id,
        userId,
        codec,
        payload: Buffer.from(record.payload),
        digest,
      });
      return saved;
    },
    { behavior: "immediate" },
  );
}

/** 書き換えられない配列で受け取ったシールの内容を、応答の形に直す。 */
const presentSlip = ({ day, patient, prescriber, groups, notes, dispenser }: LaidOutOriginal): Slip => ({
  day,
  patient: [...patient],
  prescriber: [...prescriber],
  groups: groups.map((group) => ({
    ...group,
    medicines: group.medicines.map((medicine) => ({ ...medicine, notes: [...medicine.notes] })),
    usage: [...group.usage],
    notes: [...group.notes],
  })),
  notes: [...notes],
  dispenser: [...dispenser],
});

/**
 * 記録の QR の原文を、見出しを付けて返す。記録の持ち主だけが見られる（R-24a）。
 * @throws {AppError} `not_found`。原文がないこと、許可がないこと、ごみ箱にあることを区別させない
 */
export function getOriginal(viewerId: number, id: number): CodeOriginal {
  const source = findCodeSource(getDatabase(), id);
  if (!source || !canViewOriginal(viewerId, source)) throw new AppError("not_found");
  const codec = codecOf(source.codec);
  const { sections, text } = codec.describe(source.payload);
  return {
    sections: sections.map(({ title, items }) => ({ title, items: [...items] })),
    text,
    slip: presentSlip(codec.layOut(source.payload)),
  };
}
