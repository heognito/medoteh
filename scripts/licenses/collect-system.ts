/**
 * イメージに入っている Node.js と Debian のパッケージのライセンスを、`.licenses/` に足す（R-55）。
 * イメージのビルドの中だけで動かす。`collect-app.ts` の後に、配るパッケージを写した段階で実行する。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { byName, readIndex, saveTexts, writeIndex, type Entry, type Text } from "./output.ts";

const COMMON = "/usr/share/common-licenses";

const [nodeLicense, packages] = process.argv.slice(2);
if (!nodeLicense || !packages) throw new Error("Node.js の LICENSE と、配るパッケージの記録の場所を渡す");

const node: Entry = {
  kind: "app",
  name: "Node.js",
  version: process.versions.node,
  license: "MIT",
  url: `https://nodejs.org/dist/v${process.versions.node}/`,
  isStandardText: false,
  texts: saveTexts([{ title: "LICENSE", body: readFileSync(nodeLicense, "utf8") }]),
};

/** `copyright` が全文の代わりに場所だけを書いている、共通のライセンスの文。 */
function commonTexts(copyright: string): Text[] {
  const names = [...copyright.matchAll(/\/usr\/share\/common-licenses\/([A-Za-z]+(?:-\d+(?:\.\d+)?)?)/g)];
  return [...new Set(names.map(([, name]) => name!))]
    .filter((name) => existsSync(path.join(COMMON, name)))
    .sort()
    .map((title) => ({ title, body: readFileSync(path.join(COMMON, title), "utf8") }));
}

/** `copyright` に書かれたライセンスの名前。決まった書式でないものは、名前を取り出せない。 */
function licenseNames(copyright: string): string | null {
  const names = [...copyright.matchAll(/^License:[ \t]*(\S.*?)\s*$/gm)].map(([, name]) => name!);
  return names.length > 0 ? [...new Set(names)].sort().join("、") : null;
}

const listed = execFileSync(
  "dpkg-query",
  ["-W", "-f", "${Package}\t${Version}\t${source:Package}\t${source:Version}\n", ...readdirSync(packages)],
  { encoding: "utf8" },
);
const debian = listed
  .trim()
  .split("\n")
  .map((line): Entry => {
    const [name, version, source, sourceVersion] = line.split("\t") as [string, string, string, string];
    const copyright = readFileSync(`/usr/share/doc/${name}/copyright`, "utf8");
    return {
      kind: "system",
      name,
      version,
      license: licenseNames(copyright),
      // GPL などが求める、対応するソースコードの場所。配った版のものが、後からでも手に入る。
      url: `https://snapshot.debian.org/package/${source}/${encodeURIComponent(sourceVersion)}/`,
      isStandardText: false,
      texts: saveTexts([{ title: "copyright", body: copyright }, ...commonTexts(copyright)]),
    };
  });

writeIndex([...readIndex(), node, ...debian.sort(byName)]);
