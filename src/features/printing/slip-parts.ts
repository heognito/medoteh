import type { Slip, SlipItem } from "../../contract/slip.ts";
import type { PersonalKind } from "../../domain/personal.ts";

/** シールの中で、途中で切らずに置く部分。 */
export type Part =
  /** 小さな文字で並べる項目。`own` なら、すぐ上の薬の項目なので字下げする。 */
  | { readonly kind: "items"; readonly items: readonly SlipItem[]; readonly own: boolean }
  | { readonly kind: "medicine"; readonly name: string; readonly form: Form; readonly amount: string | null }
  | { readonly kind: "usage"; readonly text: string; readonly quantity: string | null };

type Form = Slip["groups"][number]["form"];

/** できるだけ同じシールに置く、部分の組。薬と、その用法が離れると読み間違えるので、まとめる。 */
export type Section = readonly Part[];

/** 1 つの部分に入れる文字の数の上限。一番小さい紙でも、シールの高さに収まる長さにする。 */
const MAX_LENGTH = 90;

/** 長い文を、行と長さで分ける。1 つの文がシール 1 枚より長くても、続きを次のシールに送れるようにする。 */
const split = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => [...line.trim()])
    .flatMap((line) =>
      Array.from({ length: Math.ceil(line.length / MAX_LENGTH) }, (_, index) =>
        line.slice(index * MAX_LENGTH, (index + 1) * MAX_LENGTH).join(""),
      ),
    );

/** 項目を、短いものは 1 つの部分にまとめ、長いものは分ける。黒塗りにする項目は、長さが分からないように分けない。 */
function packItems(items: readonly SlipItem[], redacted: ReadonlySet<PersonalKind>, own = false): Part[] {
  const packs: { items: SlipItem[]; length: number }[] = [];
  const pieces = items.flatMap((item) =>
    item.day !== null || (item.personal && redacted.has(item.personal))
      ? [item]
      : split(item.text).map((text, index) => ({ ...item, text, label: index === 0 ? item.label : "" })),
  );
  for (const piece of pieces) {
    const last = packs.at(-1);
    const length = Math.min(piece.text.length, MAX_LENGTH);
    if (last && last.length + length <= MAX_LENGTH) {
      last.items.push(piece);
      last.length += length;
    } else packs.push({ items: [piece], length });
  }
  return packs.map(({ items }) => ({ kind: "items", items, own }));
}

/** シールの上に必ず出す氏名。原文では、カナより前にある。 */
export const patientName = (slip: Slip): SlipItem | undefined =>
  slip.patient.find(({ personal }) => personal === "name");

/**
 * シールの内容を、上から置く順の部分に分ける。日付と氏名は、どのシールにも出すので含めない。
 * @param redacted 黒塗りにする項目の種類
 */
export function toSections(slip: Slip, redacted: ReadonlySet<PersonalKind>): Section[] {
  const name = patientName(slip);
  return [
    packItems(
      slip.patient.filter((item) => item !== name),
      redacted,
    ),
    packItems(slip.prescriber, redacted),
    ...slip.groups.map(({ form, medicines, usage, quantity, notes }): Section => {
      const texts = usage.flatMap(split);
      return [
        ...medicines.flatMap((medicine): Part[] => [
          { kind: "medicine", name: medicine.name, form, amount: medicine.amount },
          ...packItems(medicine.notes, redacted, true),
        ]),
        ...(texts.length > 0 || quantity !== null
          ? (texts.length > 0 ? texts : [""]).map((text, index): Part => ({
              kind: "usage",
              text,
              quantity: index === 0 ? quantity : null,
            }))
          : []),
        ...packItems(notes, redacted, true),
      ];
    }),
    // メモの行は長くなりうるので、まとめて次のシールに送らない。
    ...packItems(slip.notes, redacted).map((part) => [part]),
    packItems(slip.dispenser, redacted),
  ].filter((section) => section.length > 0);
}

/** シールに書かれている、黒塗りにできる項目の種類。 */
export const personalKindsOf = ({ patient, prescriber, groups, notes, dispenser }: Slip): PersonalKind[] =>
  [
    ...patient,
    ...prescriber,
    ...groups.flatMap((group) => [...group.notes, ...group.medicines.flatMap(({ notes }) => notes)]),
    ...notes,
    ...dispenser,
  ].flatMap(({ personal }) => personal ?? []);

/**
 * 測った高さから、部分をシールに振り分ける。入りきらなければ、シールを増やす。
 * @param heights 部分ごとの高さ。`sections` を平らに並べた順
 * @param capacity シール 1 枚に入る高さ
 * @returns シールごとの部分。1 枚より高い部分は、それだけで 1 枚を使う
 */
export function paginate(sections: readonly Section[], heights: readonly number[], capacity: number): Part[][] {
  const pages: Part[][] = [[]];
  let used = 0;
  let index = 0;
  const place = (part: Part, height: number) => {
    if (used + height > capacity && pages.at(-1)!.length > 0) {
      pages.push([]);
      used = 0;
    }
    pages.at(-1)!.push(part);
    used += height;
  };
  for (const section of sections) {
    const own = section.map((_, offset) => heights[index + offset] ?? 0);
    const total = own.reduce((sum, height) => sum + height, 0);
    index += section.length;
    // 次のシールなら全部が入るときは、途中で分けずに送る。
    if (total <= capacity && used + total > capacity) {
      pages.push([]);
      used = 0;
    }
    section.forEach((part, offset) => place(part, own[offset]!));
  }
  return pages;
}
