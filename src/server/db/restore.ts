import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ServerConfig } from "../config.ts";
import { formatKey, readKey } from "../secret-box.ts";
import type { UnpackedArchive } from "./archive.ts";
import { createReplacedFolder, RESTORING } from "./backup.ts";

/**
 * 今のデータを、バックアップのデータに置き換える。アプリが止まっているときにだけ呼ぶ。
 *
 * 今のデータは消さずに `backups/` の中へ移す。壊れたデータからも戻せるよう、移すだけで中は読まない。
 * @returns 前のデータを移したフォルダー
 * @throws {Error} 管理者が指定した鍵がバックアップのものと違うか、書き込めないとき。今のデータは変わらない
 */
export function replaceData(config: ServerConfig, { database, secretKey }: UnpackedArchive): string {
  const { databaseFile, secretKeyFile, secretKeyProvided, backupsDir } = config;
  // 指定された鍵のファイルは管理者のものなので、書き換えない。
  if (secretKeyProvided && !readKey(secretKeyFile).equals(secretKey)) {
    throw new Error(
      `MEDOTEH_SECRET_KEY_FILE の鍵が、バックアップの鍵と違う。バックアップを取ったときの鍵を置くか、指定を外す`,
    );
  }
  // 時間のかかる書き込みを先に済ませ、入れ替えは名前の変更だけにする。同じ置き場所でないと、名前では移せない。
  mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
  const newDatabase = path.join(backupsDir, RESTORING.database);
  const newKey = path.join(backupsDir, RESTORING.secretKey);
  writeFileSync(newDatabase, database, { mode: 0o600, flush: true });
  if (!secretKeyProvided) writeFileSync(newKey, formatKey(secretKey), { mode: 0o600, flush: true });

  const replaced = createReplacedFolder(backupsDir);
  // -wal が残っていると、戻した DB に前の変更が混ざって壊れる。
  const current = [databaseFile, `${databaseFile}-wal`, `${databaseFile}-shm`];
  if (!secretKeyProvided) current.push(secretKeyFile);
  for (const file of current) {
    if (existsSync(file)) renameSync(file, path.join(replaced, path.basename(file)));
  }
  if (!secretKeyProvided) renameSync(newKey, secretKeyFile);
  renameSync(newDatabase, databaseFile);
  return replaced;
}
