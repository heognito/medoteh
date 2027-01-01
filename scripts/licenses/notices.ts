/**
 * 集めた `.licenses/` から、名前とライセンスの全文を並べた 1 つのファイルを作る。
 * 使い方: `node scripts/licenses/notices.ts <書き出すファイル>`
 *
 * イメージのビルドの中で、`collect-system.ts` の後に動かす。画面の一覧はログインしないと読めず、
 * `.licenses/` のファイルの名前は記号なので、イメージを受け取った人が、起動せずにそのまま読めるものを別に用意する。
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { OUTPUT, readIndex, type Entry } from "./output.ts";

const [output] = process.argv.slice(2);
if (!output) throw new Error("書き出すファイルの場所を渡す");

// 画面と同じ言葉を使うため、画面の文言を読む。
const { Licenses: words } = JSON.parse(readFileSync("messages/ja.json", "utf8")) as {
  readonly Licenses: Readonly<Record<"undeclared" | "standardText" | "noText", string>> & {
    readonly kinds: Readonly<Record<Entry["kind"], string>>;
  };
};

const THICK = "=".repeat(80);
const THIN = "-".repeat(80);

/** 名前と版。版が分からなければ、名前だけにする。 */
const label = ({ name, version }: Entry): string => (version ? `${name} ${version}` : name);

/** 1 件分の、名前、ライセンス、配布元、全文。 */
function section(entry: Entry): string {
  const head = [
    THICK,
    label(entry),
    `種類: ${words.kinds[entry.kind]}`,
    `ライセンス: ${entry.license ?? words.undeclared}`,
    ...(entry.url ? [`配布元: ${entry.url}`] : []),
    ...(entry.isStandardText ? [words.standardText] : []),
    ...(entry.texts.length === 0 ? [words.noText] : []),
    THICK,
  ];
  // 同じ文が何度も出るが、省かない。どの項目も、そこだけを読めば分かるようにする。
  const texts = entry.texts.map(
    ({ title, file }) => `--- ${title} ---\n\n${readFileSync(path.join(OUTPUT, "texts", file), "utf8")}`,
  );
  return [head.join("\n"), ...texts].join("\n\n");
}

// 種類の順も、画面と同じにする（文言は画面の順に書いてある）。
const kinds = Object.keys(words.kinds) as Entry["kind"][];
const index = readIndex();
const entries = kinds.flatMap((kind) => index.filter((entry) => entry.kind === kind));
const contents = kinds.map((kind) => {
  const lines = entries
    .filter((entry) => entry.kind === kind)
    .map((entry) => `  ${label(entry)} — ${entry.license ?? words.undeclared}`);
  return [`${words.kinds[kind]}（${lines.length} 件）`, ...lines].join("\n");
});
const sources = entries
  .filter((entry) => entry.kind === "system")
  .map((entry) => `  ${label(entry)}\n    ${entry.url}`);

writeFileSync(
  output,
  `${[
    "medoteh と、一緒に配っているもののライセンス\nLicenses of medoteh and third-party software",
    "一覧、ソースコードの入手方法、1 件ずつの全文の順に並べる。",
    `${THICK}\n一覧\n${THICK}`,
    ...contents,
    `${THICK}\nソースコードの入手方法 / Source code\n${THICK}`,
    // 案内の文は、リポジトリで見せるものと食い違わないように、同じファイルから写す。
    readFileSync("SOURCE_CODE.md", "utf8").trim(),
    `${THIN}\nこのイメージに入っている Debian のパッケージのソースコード\nSource code of the Debian packages in this image\n${THIN}`,
    sources.join("\n"),
    ...entries.map(section),
  ].join("\n\n")}\n`,
);
