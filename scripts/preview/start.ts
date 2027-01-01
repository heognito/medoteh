/**
 * 今のソースからイメージを作り、確認用のデータが入った、確認専用のコンテナを起動する。
 * 普段の環境とは、名前、ポート、データを分ける。データはコンテナと一緒に消えるので、何度でも最初からやり直せる。
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { previewCodes } from "./codes.ts";
import { qrImage } from "./qr-image.ts";

/** 確認用の QR の画像を置くフォルダー。git には入れない。 */
const CODES = path.join(import.meta.dirname, "../../preview-qr");

const NAME = "medoteh-preview";
const PORT = process.env.MEDOTEH_PREVIEW_PORT || "3453";
/**
 * パスキーを試すための、このコンピューターの中だけで開く入口。
 * 自己署名の証明書の警告が出るアドレスでは、ブラウザがパスキーを使わせない。暗号化しない localhost なら使える。
 */
const PASSKEY_PORT = Number(PORT) + 1;
/** Cookie はポートを区別しない。`localhost` のままだと、普段の環境か HTTPS の側の Cookie とぶつかり、ログインできない。 */
const PASSKEY_URL = `http://medoteh.localhost:${PASSKEY_PORT}`;
const ROOT = path.join(import.meta.dirname, "../..");

/** 起動を待つ、最も長い時間（秒）。 */
const START_TIMEOUT = 60;

/**
 * docker コマンドを実行する。
 * @returns 標準出力。`show` なら画面に出し、空文字を返す
 * @throws コマンドが失敗したとき
 */
function docker(args: readonly string[], { show = false } = {}): string {
  const result = spawnSync("docker", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", show ? "inherit" : "pipe", "inherit"],
  });
  if (result.status !== 0) throw new Error(`docker ${args[0]} が失敗した`);
  return result.stdout?.trim() ?? "";
}

/** 前に起動した確認用のコンテナを、データと QR の画像ごと消す。 */
function stop(): void {
  const found = docker(["ps", "--all", "--quiet", "--filter", `name=^${NAME}$`]);
  if (found) docker(["rm", "--force", "--volumes", found]);
  rmSync(CODES, { recursive: true, force: true });
}

/** スマホからも開けるように、このコンピューターの LAN での IP アドレスを調べる。Docker の中だけのものは除く。 */
const lanAddresses = () =>
  Object.entries(networkInterfaces())
    .filter(([name]) => !/^(docker|br-|veth|virbr)/.test(name))
    .flatMap(([, addresses]) => addresses ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map(({ address }) => address);

/** ヘルスチェックが通るまで待つ。 */
async function waitUntilHealthy(): Promise<void> {
  for (let second = 0; second < START_TIMEOUT; second += 1) {
    if (docker(["inspect", "--format", "{{.State.Health.Status}}", NAME]) === "healthy") return;
    await sleep(1000);
  }
  throw new Error(`起動しない。docker logs ${NAME} で調べる`);
}

stop();
if (!process.argv.includes("--stop")) {
  console.log("イメージを作っている（1 分ほどかかる）");
  docker(["build", "--quiet", "--file", "docker/Dockerfile", "--tag", "medoteh:preview", "."]);
  const hosts = lanAddresses();
  docker([
    ...["run", "--detach", "--name", NAME, "--publish", `${PORT}:3443`],
    ...["--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"],
    // HTTP の側をコンテナの外から開けるようにする。ほかのコンピューターからは届かない。
    ...["--publish", `127.0.0.1:${PASSKEY_PORT}:3000`, "--env", "MEDOTEH_TRUST_PROXY=true"],
    ...["--env", `MEDOTEH_TLS_HOSTS=${hosts.join(",")}`],
    // 配布するイメージに入れないものを、確認するときだけ読めるようにする。
    ...["--volume", `${import.meta.dirname}:/app/scripts/preview:ro`],
    "medoteh:preview",
  ]);
  await waitUntilHealthy();
  docker(["exec", NAME, "node", "scripts/preview/data.ts"], { show: true });
  mkdirSync(CODES);
  console.log(`\n■ お薬手帳の QR（「記録を追加」の「QR から登録」で読む画像）\n${CODES}`);
  for (const { file, steps, contents } of previewCodes(Date.now())) {
    writeFileSync(path.join(CODES, file), qrImage(contents));
    console.log(`  ${file}: ${steps}`);
  }
  console.log("スマホで確かめるときは、画像をこのコンピューターの画面に出し、「カメラで読む」で映す。");
  console.log("\n開くページ:");
  for (const host of ["localhost", ...hosts]) console.log(`  https://${host}:${PORT}`);
  console.log(`  ${PASSKEY_URL}（パスキーを試すとき。このコンピューターだけで開ける）`);
  console.log("終わったら npm run preview:stop で、データごと消す。");
}
