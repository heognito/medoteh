/**
 * バックアップを標準出力に書く。`medoteh-admin backup` から使う（ADR-0004）。
 * 知らせは標準エラーに出し、バックアップに混ぜない。
 */
import { loadConfig } from "../config.ts";
import { packArchive } from "../db/archive.ts";
import { readKey } from "../secret-box.ts";

try {
  const { databaseFile, secretKeyFile } = loadConfig();
  process.stdout.write(packArchive(databaseFile, readKey(secretKeyFile).toString("base64")));
} catch (error) {
  console.error("バックアップを取れない:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
