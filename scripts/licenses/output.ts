import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { LicenseIndex } from "../../src/contract/license.ts";

/** 一覧の 1 件。形は、サーバーが読む `licenseIndexSchema` と同じにする。 */
export type Entry = LicenseIndex[number];

/** 本文の見出しと中身。 */
export interface Text {
  readonly title: string;
  readonly body: string;
}

/** 集めた結果を置くフォルダー。サーバーは `src/server/services/licenses.ts` で読む。 */
export const OUTPUT = path.join(process.cwd(), ".licenses");

/**
 * ライセンスの文をファイルに書く。同じ文は多くのパッケージで使うので、1 つのファイルにまとめる。
 * @returns 一覧に入れる見出しとファイルの名前
 */
export function saveTexts(texts: readonly Text[]): Entry["texts"] {
  mkdirSync(path.join(OUTPUT, "texts"), { recursive: true });
  return texts.map(({ title, body }) => {
    const text = `${body
      .replaceAll("\r\n", "\n")
      .replace(/^\uFEFF/, "")
      .replace(/^\n+/, "")
      .trimEnd()}\n`;
    const file = `${createHash("sha256").update(text).digest("hex").slice(0, 32)}.txt`;
    writeFileSync(path.join(OUTPUT, "texts", file), text);
    return { title, file };
  });
}

/** 一覧を読む。 */
export const readIndex = (): Entry[] => JSON.parse(readFileSync(path.join(OUTPUT, "index.json"), "utf8")) as Entry[];

/** 一覧を書く。 */
export const writeIndex = (entries: readonly Entry[]): void =>
  writeFileSync(path.join(OUTPUT, "index.json"), JSON.stringify(entries));

/** 名前の順に並べる。どの端末で作っても同じ順にするため、言語の設定に頼らない。 */
export const byName = (a: Entry, b: Entry): number => {
  const [left, right] = [a.name.toLowerCase(), b.name.toLowerCase()];
  return left < right ? -1 : left > right ? 1 : 0;
};
