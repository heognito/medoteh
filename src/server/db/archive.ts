import { existsSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { openDatabase, type AppDatabase } from "./client.ts";
import { inspectHistory } from "./migrate.ts";

/** バックアップの形の番号。古い medoteh が、知らない形を読み違えないために入れる。形を変えたら増やす。 */
const FORMAT = 1;

/** バックアップにだけ足す表。鍵と、取った時点を 1 行で持つ。 */
const TABLE = "medoteh_backup";

/**
 * SQLite のファイルのヘッダーで、書き方と読み方の版が入る位置（SQLite の File Format の 1.3.3）。
 * 2 は WAL、1 は WAL でないことを表す。
 */
const JOURNAL_VERSIONS = [18, 19] as const;

/**
 * DB の全ページが読めて、つじつまが合うかを調べる。
 * @throws {Error} 壊れているとき。結果には記録の一部が出ることがあるので、文には含めない
 */
function assertIntact({ $client }: AppDatabase): void {
  if ($client.pragma("integrity_check", { simple: true }) !== "ok") throw new Error("DB が壊れている");
}

/**
 * メモリーの中に、DB の写しを作る。使っている DB には触れない。
 * @param bytes SQLite のファイルの中身。ヘッダーを書き換える
 */
function openCopy(bytes: Buffer): AppDatabase {
  // WAL の DB は、メモリーの中では開けない。serialize は WAL の変更も含めるので、印だけを変えてよい。
  for (const offset of JOURNAL_VERSIONS) bytes[offset] = 1;
  return openDatabase(bytes);
}

/**
 * 記録と鍵を 1 つにまとめたバックアップを作る（ADR-0004）。
 *
 * 中身は、鍵の表を足した SQLite のファイルを gzip にしたものである。鍵と記録が入るので、書きかけのものが
 * ディスクに残らないように、メモリーの中だけで作る。アプリが動いていても、ある一時点のまとまった内容になる。
 * @param databaseFile SQLite のファイル
 * @param secretKey 秘密情報の暗号鍵（Base64）
 * @returns バックアップのファイルの中身
 * @throws {Error} DB がないか、壊れているとき。壊れたもので、前の正しいバックアップを置き換えさせない
 */
export function packArchive(databaseFile: string, secretKey: string): Buffer {
  // なければ SQLite が空の DB を作ってしまう。
  if (!existsSync(databaseFile)) throw new Error(`${databaseFile} がない`);
  const database = openDatabase(databaseFile);
  const copy = openCopy(database.$client.serialize());
  database.$client.close();
  assertIntact(copy);
  copy.$client.exec(
    `CREATE TABLE ${TABLE} (format INTEGER NOT NULL, created_at INTEGER NOT NULL, secret_key TEXT NOT NULL)`,
  );
  copy.$client.prepare(`INSERT INTO ${TABLE} VALUES (?, ?, ?)`).run(FORMAT, Date.now(), secretKey);
  return gzipSync(copy.$client.serialize());
}

/** バックアップから取り出した、すぐに使える形のデータ。 */
export interface UnpackedArchive {
  /** SQLite のファイルの中身。鍵の表は消してある。 */
  readonly database: Buffer;
  /** 秘密情報の暗号鍵。 */
  readonly secretKey: Buffer;
  /** バックアップを取った時点。 */
  readonly createdAt: Date;
  /** データを最後に使った版。 */
  readonly version: string;
}

/**
 * {@link packArchive} で作ったものを調べ、データを取り出す。ディスクには何も書かない。
 * @param bytes バックアップのファイルの中身
 * @param migrationsFolder この版の SQL を置いたフォルダー
 * @param appVersion 動いているアプリの版
 * @throws {Error} バックアップでないか、壊れているか、この版で使えないとき
 */
export function unpackArchive(bytes: Buffer, migrationsFolder: string, appVersion: string): UnpackedArchive {
  let database: AppDatabase;
  try {
    // gzip の検査で、途中で切れたファイルと、内容が変わったファイルが分かる。
    database = openCopy(gunzipSync(bytes));
    assertIntact(database);
  } catch (error) {
    throw new Error("medoteh のバックアップではないか、ファイルが壊れている", { cause: error });
  }
  const { $client } = database;
  if (!$client.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(TABLE)) {
    throw new Error("medoteh のバックアップではない");
  }
  const { format } = $client.prepare(`SELECT format FROM ${TABLE}`).get() as { format: number };
  if (format !== FORMAT) throw new Error("新しい版の medoteh で取ったバックアップなので、読めない");
  const { created_at: createdAt, secret_key: secretKey } = $client.prepare(`SELECT * FROM ${TABLE}`).get() as {
    created_at: number;
    secret_key: string;
  };
  const { lastVersion } = inspectHistory(database, readMigrationFiles({ migrationsFolder }), appVersion);

  // 使う DB に鍵を残さない。secure_delete が有効なので、空いた場所からも読めない。
  $client.exec(`DROP TABLE ${TABLE}`);
  // バックアップの後でログアウトさせた端末が、またログイン中に戻らないようにする（S-41）。
  $client.exec("DELETE FROM sessions");
  return {
    database: $client.serialize(),
    secretKey: Buffer.from(secretKey, "base64"),
    createdAt: new Date(createdAt),
    version: lastVersion,
  };
}
