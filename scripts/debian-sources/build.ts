/**
 * 配布するイメージに入っている Debian のパッケージのソースコードを集め、手元に残すイメージを作る（ADR-0007）。
 * 使い方: `npm run debian-sources -- medoteh:<版>`
 *
 * タグは `from-<medoteh の版>-debian-<Debian の版>` とし、その版から使い始めた Debian を表す。
 * 中身がすでにあるイメージでそろうなら、新しく作らない。
 *
 * `ghcr.io/heognito/medoteh:<版>` のような、公開するイメージを渡すと、一緒に公開するソースのイメージ
 * （`ghcr.io/heognito/medoteh-debian-sources:<版>`）も手元に作る。送るのは release のワークフローが行う（ADR-0007）。
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const NAME = "medoteh-debian-sources";
/** 集めたソースの一覧を書いておくラベル。中を開かずに、足りるかどうかを調べるために使う。 */
const LABEL = "medoteh.debian-sources";
/** 公開するイメージの置き場所。ここのものを渡されたときだけ、公開するソースのイメージも作る。 */
const PUBLIC = "ghcr.io/heognito/medoteh";

/**
 * docker コマンドを実行する。
 * @returns 標準出力。`show` なら画面に出し、空文字を返す
 * @throws {Error} コマンドが失敗したとき
 */
function docker(args: readonly string[], { show = false } = {}): string {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", show ? "inherit" : "pipe", "inherit"],
  });
  if (result.status !== 0) throw new Error(`docker ${args[0]} が失敗した`);
  return result.stdout?.trim() ?? "";
}

/** 調べるイメージの中の Node.js で、短いスクリプトを動かす。イメージにシェルや dpkg は入っていない（ADR-0006）。 */
const evaluate = (image: string, script: string) =>
  docker(["run", "--rm", "--network", "none", "--entrypoint", "node", image, "-e", script]);

/** 残してあるパッケージの記録（docker/rootfs.sh）を、1 件ずつ文字列で返すスクリプト。 */
const READ_RECORDS = `const fs = require("fs"), folder = "/var/lib/dpkg/status.d/";
  console.log(JSON.stringify(fs.readdirSync(folder).map((name) => fs.readFileSync(folder + name, "utf8"))))`;

/**
 * イメージを作るのに使われたソースを、`名前=版` の形で返す。
 * パッケージに取り込まれた別のソース（Built-Using と Static-Built-Using）も含める。Rust のプログラムなどに要る。
 */
function sourcesIn(image: string): string[] {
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

/** 今までに作ったイメージのタグと、入っているソースを返す。 */
function existing(): { readonly tag: string; readonly sources: ReadonlySet<string> }[] {
  const tags = docker(["images", NAME, "--format", "{{.Tag}}"]).split("\n").filter(Boolean);
  return tags.map((tag) => {
    const label = docker(["image", "inspect", `${NAME}:${tag}`, "--format", `{{index .Config.Labels "${LABEL}"}}`]);
    return { tag, sources: new Set(label.split(" ")) };
  });
}

const [image] = process.argv.slice(2);
if (!image) throw new Error("調べるイメージを指定する。例: npm run debian-sources -- medoteh:1.2.0");

const sources = sourcesIn(image);
const read = (file: string) => evaluate(image, `console.log(require("fs").readFileSync("${file}", "utf8"))`);
const { version } = JSON.parse(read("/app/package.json")) as { readonly version: string };
const debian = read("/etc/debian_version");
const images = existing();
const covering = images.find((item) => sources.every((source) => item.sources.has(source)));
let kept = covering?.tag;

if (covering) {
  console.log(`${image} のソースは ${NAME}:${covering.tag} にすべてある。新しく作らない。`);
} else {
  // 同じ版のまま Debian だけを更新して作り直すと、名前が重なる。前のものを上書きすると、配った版のソースを失う。
  const base = `from-${version}-debian-${debian}`;
  const isUsed = (tag: string) => images.some((item) => item.tag === tag);
  let tag = base;
  for (let revision = 2; isUsed(tag); revision += 1) tag = `${base}-r${revision}`;

  const context = mkdtempSync(path.join(tmpdir(), `${NAME}-`));
  try {
    for (const file of ["Dockerfile", "fetch.sh"])
      cpSync(path.join(import.meta.dirname, file), path.join(context, file));
    writeFileSync(path.join(context, "sources.txt"), `${sources.join("\n")}\n`);
    writeFileSync(
      path.join(context, "README.txt"),
      `medoteh ${version} から使っている Debian ${debian} のソースコード（${sources.length} 件）

unpacked/   読むために展開したもの。Debian の修正も当ててある
original/   Debian が配っているままのもの。求められたら、これを渡す
sources.txt 入っているソースの名前と版
`,
    );
    const labels = [
      "--label",
      `${LABEL}=${sources.join(" ")}`,
      "--label",
      `org.opencontainers.image.version=${version}`,
    ];
    docker(["build", ...labels, "-t", `${NAME}:${tag}`, context], { show: true });
  } finally {
    rmSync(context, { recursive: true, force: true });
  }
  kept = tag;
  console.log(`${NAME}:${tag} を作った（${sources.length} 件）。読むには: docker run --rm -it ${NAME}:${tag}`);
}

if (image.startsWith(`${PUBLIC}:`)) {
  const target = `${PUBLIC}-debian-sources:${version}`;
  const file = path.join(import.meta.dirname, "public.Dockerfile");
  // 使うのは手元のイメージの中身だけなので、文脈には、この道具のフォルダーを渡す。
  const build = ["build", "-f", file, "--build-arg", `SOURCES=${NAME}:${kept}`, "-t", target, import.meta.dirname];
  docker(build, { show: true });
  console.log(`${target} を作った。medoteh のイメージより先に公開する: docker push ${target}`);
}
