import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { loadConfig } from "../config.ts";
import * as schema from "./schema.ts";

/** スキーマの型が付いた DB。`$client` から better-sqlite3 の接続を取れる。 */
export type AppDatabase = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** DB とトランザクションのどちらでも受け取れる型。repositories の引数に使う。 */
export type Executor = BaseSQLiteDatabase<"sync", Database.RunResult, typeof schema>;

/**
 * SQLite を開き、接続ごとに必要な設定をする。
 * @param source SQLite のファイル。中身を渡すと、メモリーの中に写しを開く
 * @returns 開いた DB。閉じるのは呼び出し側の責任とする。
 * @throws ファイルを開けないとき
 */
export function openDatabase(source: string | Buffer): AppDatabase {
  const client = new Database(source);
  client.pragma("journal_mode = WAL");
  // 外部キー制約は接続ごとの設定で、初期値は無効である。開くたびに有効にする。
  client.pragma("foreign_keys = ON");
  client.pragma("busy_timeout = 5000");
  // 完全に消した記録が、ファイルの空き領域から読めないようにする。
  client.pragma("secure_delete = ON");
  return drizzle({ client, schema });
}

/** 開発中の再読み込みでモジュールが作り直されても、接続を増やさないための置き場所。 */
const holder = globalThis as typeof globalThis & { medotehDatabase?: AppDatabase };

/**
 * API の処理で共有する DB を返す。
 * `next build` が Route Handler を読み込むだけで DB を作らないよう、最初に使うときに開く。
 */
export function getDatabase(): AppDatabase {
  holder.medotehDatabase ??= openDatabase(loadConfig().databaseFile);
  return holder.medotehDatabase;
}
