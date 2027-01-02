/**
 * 前の版と一緒に公開したソースのイメージのうち、中身が同じで、そのまま使えるものを探す（ADR-0007）。
 * 使い方: `node scripts/debian-sources/published.ts ghcr.io/heognito/medoteh:<版>`
 *
 * 使えるものがあれば、その名前を `<イメージ>@<ハッシュ>` の形で標準出力に書く。なければ何も書かないので、`build.ts` で作る。
 * 探すだけで、送信はしない。新しい版のタグを付けるのは release のワークフローが行う。
 */
import { spawnSync } from "node:child_process";
import { LABEL, sourcesIn } from "./sources.ts";

/** さかのぼる版の数。タグだけがあり、イメージを公開しなかった版は飛ばす。 */
const MAX_VERSIONS = 5;

/** `docker buildx imagetools inspect` の結果のうち、使うもの。CPU ごとに分かれたイメージでは、`config` がない。 */
interface Inspected {
  readonly manifest: { readonly digest: string };
  readonly image?: { readonly config?: { readonly Labels?: Readonly<Record<string, string>> } };
}

/**
 * コマンドの標準出力を返す。失敗したら、理由を標準エラーに出して `null` を返す。
 * 探せなくても、作り直せば公開できるので、リリースは止めない。
 */
function tryRun(command: string, args: readonly string[]): string | null {
  const { status, stdout } = spawnSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  return status === 0 ? stdout : null;
}

const [image] = process.argv.slice(2);
const [, name, version] = /^(.+):([^:/]+)$/.exec(image ?? "") ?? [];
if (!image || !name || !version) throw new Error("調べるイメージを指定する。例: ghcr.io/heognito/medoteh:1.2.0");

const repository = `${name}-debian-sources`;
const wanted = sourcesIn(image).join(" ");
// Actions は今のタグだけを取ってくるので、ほかの版はリモートに聞く。新しい順に並べる。
const tags = tryRun("git", ["ls-remote", "--tags", "--refs", "--sort=-v:refname", "origin", "v*"]) ?? "";
const versions = [...tags.matchAll(/refs\/tags\/v(\S+)$/gm)]
  .map(([, found]) => found!)
  .filter((one) => one !== version);

for (const previous of versions.slice(0, MAX_VERSIONS)) {
  const inspect = ["buildx", "imagetools", "inspect", `${repository}:${previous}`, "--format", "{{json .}}"];
  const output = tryRun("docker", inspect);
  if (output === null) continue;
  const { manifest, image: found } = JSON.parse(output) as Inspected;
  // ラベルのない古いものと、1 つでも違うものは使わない。見つかった中でいちばん新しい版とだけ比べる。
  const isSame = found?.config?.Labels?.[LABEL]?.split(" ").sort().join(" ") === wanted;
  console.error(`${repository}:${previous} と${isSame ? "同じなので、作らずに使う" : "違うので、新しく作る"}。`);
  // 調べた後にタグが付け替えられても、同じものを指すように、ハッシュで指定する。
  if (isSame) console.log(`${repository}@${manifest.digest}`);
  break;
}
