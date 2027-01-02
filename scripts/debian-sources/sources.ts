/** イメージを調べる処理のうち、ソースのイメージを作る `build.ts` と、公開済みのものを探す `published.ts` が一緒に使うもの。 */
import { spawnSync } from "node:child_process";

/** 集めたソースの一覧を書いておくラベル。中を開かずに、足りるかどうかを調べるために使う。 */
export const LABEL = "medoteh.debian-sources";

/**
 * docker コマンドを実行する。
 * @returns 標準出力。`show` なら画面に出し、空文字を返す
 * @throws {Error} コマンドが失敗したとき
 */
export function docker(args: readonly string[], { show = false } = {}): string {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", show ? "inherit" : "pipe", "inherit"],
  });
  if (result.status !== 0) throw new Error(`docker ${args[0]} が失敗した`);
  return result.stdout?.trim() ?? "";
}

/** 調べるイメージの中の Node.js で、短いスクリプトを動かす。イメージにシェルや dpkg は入っていない（ADR-0006）。 */
export const evaluate = (image: string, script: string) =>
  docker(["run", "--rm", "--network", "none", "--entrypoint", "node", image, "-e", script]);

/** 残してあるパッケージの記録（docker/rootfs.sh）を、1 件ずつ文字列で返すスクリプト。 */
const READ_RECORDS = `const fs = require("fs"), folder = "/var/lib/dpkg/status.d/";
  console.log(JSON.stringify(fs.readdirSync(folder).map((name) => fs.readFileSync(folder + name, "utf8"))))`;

/**
 * イメージを作るのに使われたソースを、`名前=版` の形で返す。
 * パッケージに取り込まれた別のソース（Built-Using と Static-Built-Using）も含める。Rust のプログラムなどに要る。
 */
export function sourcesIn(image: string): string[] {
  const records = JSON.parse(evaluate(image, READ_RECORDS)) as string[];
  const found = records.flatMap((record) => {
    const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(record)?.[1];
    // Source は、名前か版がパッケージと違うときだけ書かれる。版は、違うときだけ括弧に入る。
    const [source, own] = (field("Source") ?? field("Package")!).split(/[ ()]+/);
    const embedded = `${field("Built-Using") ?? ""}, ${field("Static-Built-Using") ?? ""}`;
    return [
      `${source}=${own || field("Version")}`,
      ...[...embedded.matchAll(/([^\s,]+) \(= ([^)]+)\)/g)].map(([, name, version]) => `${name}=${version}`),
    ];
  });
  return [...new Set(found)].sort();
}
