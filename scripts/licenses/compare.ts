/**
 * 依存を変える前と後の `.licenses/` を比べ、増えたもの、なくなったもの、ライセンスか文が変わったものを出す。
 * 使い方: `npm run licenses:compare -- <変える前の .licenses の写し>`
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { OUTPUT, type Entry } from "./output.ts";

/** フォルダーの一覧を、種類と名前ごとにまとめる。同じ名前で、版の違うものが入ることがある。 */
function readGroups(folder: string): Map<string, Entry[]> {
  const entries = JSON.parse(readFileSync(path.join(folder, "index.json"), "utf8")) as Entry[];
  return Map.groupBy(entries, ({ kind, name }) => `${kind} ${name}`);
}

/** 比べられるように、項目の値を並べて 1 つの文字にする。 */
const join = (entries: readonly Entry[], valueOf: (entry: Entry) => string | null) =>
  [...new Set(entries.map((entry) => valueOf(entry) ?? "なし"))].sort().join(", ");

const versions = (entries: readonly Entry[]) => join(entries, ({ version }) => version);
const licenses = (entries: readonly Entry[]) => join(entries, ({ license }) => license);
// 文のファイルの名前は、中身のハッシュである。
const texts = (entries: readonly Entry[]) => join(entries, ({ texts }) => texts.map(({ file }) => file).join("+"));

const folder = process.argv[2];
if (!folder) throw new Error("変える前の .licenses の写しを指定する");
const before = readGroups(folder);
const after = readGroups(OUTPUT);

const lines: string[] = [];
for (const [key, entries] of after) {
  const old = before.get(key);
  if (!old) {
    lines.push(`追加: ${key} ${versions(entries)}（${licenses(entries)}）`);
    continue;
  }
  const changes = [
    versions(old) !== versions(entries) && `版 ${versions(old)} → ${versions(entries)}`,
    licenses(old) !== licenses(entries) && `【ライセンス】${licenses(old)} → ${licenses(entries)}`,
    texts(old) !== texts(entries) && "【文】が変わった",
  ].filter(Boolean);
  if (changes.length > 0) lines.push(`変更: ${key} ${changes.join("、")}`);
}
for (const [key, entries] of before) {
  if (!after.has(key)) lines.push(`削除: ${key} ${versions(entries)}（${licenses(entries)}）`);
}
console.log(lines.length > 0 ? lines.join("\n") : "違いはない");
