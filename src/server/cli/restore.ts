/**
 * 標準入力のバックアップに戻す。`medoteh-admin restore` が、アプリを止めてから使う（ADR-0004）。
 */
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { loadConfig } from "../config.ts";
import { unpackArchive } from "../db/archive.ts";
import { replaceData } from "../db/restore.ts";
import { APP_VERSION } from "../version.ts";

/** 同じコンテナの中でアプリが動いているか。`docker exec` で直接呼ばれたときに気づくために調べる。 */
const isRunning = (port: number): Promise<boolean> =>
  fetch(`http://127.0.0.1:${port}/api/v1/health`).then(
    () => true,
    () => false,
  );

try {
  const config = loadConfig();
  if (await isRunning(config.httpPort)) throw new Error("medoteh が動いている。medoteh-admin restore を使う");
  const migrationsFolder = path.join(import.meta.dirname, "../../../drizzle");
  const archive = unpackArchive(await buffer(process.stdin), migrationsFolder, APP_VERSION);
  const replaced = replaceData(config, archive);
  const at = archive.createdAt.toLocaleString("ja-JP", { timeZoneName: "short" });
  console.log(`${at} のバックアップ（v${archive.version}）に戻した。前のデータは ${replaced} に 30 日残す`);
} catch (error) {
  console.error("復元できない:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
