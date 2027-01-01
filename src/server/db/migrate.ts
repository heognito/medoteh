import { rmSync } from "node:fs";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { assertDirectUpgrade, decodeVersion, encodeVersion } from "../version.ts";
import { backUp, pruneBackups } from "./backup.ts";
import { openDatabase, type AppDatabase } from "./client.ts";

/** 適用の記録。drizzle-orm が作るものと同じ名前と形にする。 */
const TABLE = "__drizzle_migrations";

/** {@link runMigrations} の引数。 */
export interface MigrationOptions {
  /** SQLite のファイル。なければ作る。 */
  readonly databaseFile: string;
  /** SQL を置いたフォルダー。 */
  readonly migrationsFolder: string;
  /** 適用の前に取る控えの置き場所。 */
  readonly backupsDir: string;
  /** 動いているアプリの版。 */
  readonly appVersion: string;
}

/** 適用済みの SQL のハッシュを、適用した順に返す。 */
function listApplied({ $client }: AppDatabase): string[] {
  const exists = $client.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(TABLE);
  if (!exists) return [];
  // id には値が入らないので、rowid で並べる。created_at は SQL を作った時刻で、適用した順とは限らない。
  return $client.prepare(`SELECT hash FROM ${TABLE} ORDER BY rowid`).pluck().all() as string[];
}

/**
 * 適用済みの SQL が、この版の SQL の先頭と 1 つずつ一致するかを調べる。
 * @throws {Error} 一致しないとき。どの形の DB なのか分からないので、触らずに止める
 */
function assertKnownHistory(applied: readonly string[], known: readonly string[]): void {
  const mismatch = applied.findIndex((hash, index) => hash !== known[index]);
  if (mismatch === -1) return;
  if (mismatch === known.length) {
    throw new Error(
      "データは、これより新しい版で使われている。新しい版で起動するか、更新前のバックアップに戻す（docs/operations/update.md）",
    );
  }
  throw new Error(`適用済みのマイグレーションの ${mismatch + 1} 番目が、この版の内容と違う`);
}

/** SQL と、そのハッシュの一覧。 */
type Migrations = ReturnType<typeof readMigrationFiles>;

/**
 * この版で使えるデータかを調べる。DB は変えない。
 * @param migrations この版の SQL
 * @param appVersion 動いているアプリの版
 * @returns データを最後に使った版と、適用済みの SQL の数。空の DB では 0 になる
 * @throws {Error} 古すぎるか、新しすぎるか、内容が違うとき
 */
export function inspectHistory(
  database: AppDatabase,
  migrations: Migrations,
  appVersion: string,
): { readonly lastVersion: string; readonly appliedCount: number } {
  const applied = listApplied(database);
  // 作ったばかりの DB では 0 になり、0.0.0 として扱われる。
  const lastVersion = decodeVersion(database.$client.pragma("user_version", { simple: true }) as number);
  if (applied.length > 0) assertDirectUpgrade(lastVersion, appVersion);
  assertKnownHistory(
    applied,
    migrations.map(({ hash }) => hash),
  );
  return { lastVersion, appliedCount: applied.length };
}

/**
 * 未適用のマイグレーションをすべて適用する。
 *
 * drizzle-orm の `migrate` は使わない。適用済みの SQL の書き換え、新しすぎる DB、作成日時の古い SQL の適用漏れを
 * 見逃し、ほかの表から参照される表を作り直せないためである（ADR-0003）。
 * @throws 適用できないとき。DB は元のまま残る。古いスキーマのまま動かさないよう、呼び出し側は起動を止める。
 */
export function runMigrations({ databaseFile, migrationsFolder, backupsDir, appVersion }: MigrationOptions): void {
  const migrations = readMigrationFiles({ migrationsFolder });
  const database = openDatabase(databaseFile);
  const { $client } = database;
  try {
    const { lastVersion, appliedCount } = inspectHistory(database, migrations, appVersion);
    const pending = migrations.slice(appliedCount);
    if (pending.length > 0) {
      const backup = appliedCount > 0 ? backUp(database, backupsDir, lastVersion) : undefined;
      try {
        apply(database, pending, appliedCount);
      } catch (error) {
        // DB は元に戻っているので控えは要らない。残すと、再起動を繰り返したときに増え続ける。
        if (backup) rmSync(backup);
        throw error;
      }
      if (backup) console.log(`データの形を更新した。更新前の控え: ${backup}`);
      pruneBackups(backupsDir);
    }
    $client.pragma(`user_version = ${encodeVersion(appVersion)}`);
  } finally {
    $client.close();
  }
}

/**
 * マイグレーションを 1 つのトランザクションで適用する。
 * @param appliedCount 調べたときに適用済みだった数
 * @throws SQL が失敗したか、外部キーの参照先がなくなったとき。すべて巻き戻る
 */
function apply(database: AppDatabase, pending: Migrations, appliedCount: number): void {
  const { $client } = database;
  // SQLite では、表の作り直しに外部キーの無効化が要る。この設定は、トランザクションの中では変えられない。
  // 接続はこの後で閉じるので、有効に戻す必要はない。
  $client.pragma("foreign_keys = OFF");
  $client
    .transaction(() => {
      if (listApplied(database).length !== appliedCount) {
        throw new Error("別のプロセスが同じデータを更新した。コンテナを 1 つだけにして起動し直す");
      }
      $client.exec(
        `CREATE TABLE IF NOT EXISTS ${TABLE} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)`,
      );
      const record = $client.prepare(`INSERT INTO ${TABLE} (hash, created_at) VALUES (?, ?)`);
      for (const { sql, hash, folderMillis } of pending) {
        for (const statement of sql) $client.exec(statement);
        record.run(hash, folderMillis);
      }
      // 行の内容は記録なので、エラーには数だけを出す。
      const broken = $client.pragma("foreign_key_check") as unknown[];
      if (broken.length > 0) throw new Error(`マイグレーションの後で、参照先のない行が ${broken.length} 件ある`);
    })
    .immediate();
}
