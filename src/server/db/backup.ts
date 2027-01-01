import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import type { AppDatabase } from "./client.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 控えを残す期間。完全に消した記録も控えには残るので、いつまでも持たない（ADR-0003）。
 */
const RETENTION_MS = 30 * DAY_MS;

/** 残す控えの数。 */
const MAX_BACKUPS = 3;

/** 書きかけの控えの名前。書き終えるまで、正しい控えと区別する。 */
const PARTIAL_NAME = "partial.tmp";

/** 控えの名前。この形のファイルだけを消し、管理者が置いたほかのファイルには触れない。 */
const NAME = /^medoteh-v[\d.]+-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z\.sqlite$/;

/** 復元するデータを、入れ替えるまで置いておくファイルの名前。 */
export const RESTORING = { database: "restoring.sqlite", secretKey: "restoring.key" } as const;

/** 復元で置き換えた、前のデータを入れるフォルダーの名前。 */
const REPLACED_NAME = /^replaced-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z$/;

/** 名前に入れる時点を作る。例: `20261230T010203456Z` */
const stampOf = (at: Date): string => at.toISOString().replace(/[-:.]/g, "");

/** 名前に入れた時点を、UNIX ミリ秒に戻す。 */
function readStamp(match: RegExpExecArray): number {
  const [year, month, day, hour, minute, second, ms] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return Date.UTC(year, month - 1, day, hour, minute, second, ms);
}

/**
 * 復元で置き換える、今のデータを入れるフォルダーを作る。
 * @returns 作ったフォルダー。控えと同じ期間を過ぎたら、{@link pruneBackups} が消す
 */
export function createReplacedFolder(directory: string): string {
  const folder = path.join(directory, `replaced-${stampOf(new Date())}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

/** 書きかけの控えと、復元の途中で残ったものを消す。強制終了すると、SQLite のジャーナルも一緒に残る。 */
function removePartial(directory: string): void {
  const names = [PARTIAL_NAME, `${PARTIAL_NAME}-journal`, RESTORING.database, RESTORING.secretKey];
  for (const name of names) rmSync(path.join(directory, name), { force: true });
}

/**
 * DB 全体を 1 つのファイルに写す。WAL にある変更も含まれる。
 * @param database 写す DB。トランザクションの中では呼べない
 * @param directory 控えの置き場所。なければ作る
 * @param version データを最後に使った版。どの版に戻せばよいかが分かるよう、名前に入れる
 * @returns 控えのファイル
 * @throws 書き込めないとき。控えがないままスキーマを変えないよう、呼び出し側は処理をやめる
 */
export function backUp(database: AppDatabase, directory: string, version: string): string {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, `medoteh-v${version}-${stampOf(new Date())}.sqlite`);
  // 途中で止まったものを正しい控えと間違えないよう、書き終えてから名前を付ける。
  const partial = path.join(directory, PARTIAL_NAME);
  removePartial(directory);
  database.$client.prepare("VACUUM INTO ?").run(partial);
  chmodSync(partial, 0o600);
  renameSync(partial, file);
  return file;
}

/**
 * 期間を過ぎた控えと、数の上限を超えた古い控え、書きかけの控え、期間を過ぎた復元の前のデータを消す。何度呼んでもよい。
 * @param directory 控えの置き場所。なければ何もしない
 * @throws 消せないとき
 */
export function pruneBackups(directory: string): void {
  if (!existsSync(directory)) return;
  // 記録が入っているのに、名前から期限を判定できないので、見つけたら必ず消す。
  // backUp は同期的に終わるので、同じプロセスが書いている途中のものを消すことはない。復元は、アプリを止めて行う。
  removePartial(directory);
  const names = readdirSync(directory);
  for (const name of names) {
    const match = REPLACED_NAME.exec(name);
    if (match && Date.now() - readStamp(match) > RETENTION_MS) rmSync(path.join(directory, name), { recursive: true });
  }
  const backups = names
    .flatMap((name) => {
      const match = NAME.exec(name);
      return match ? [{ name, at: readStamp(match) }] : [];
    })
    .sort((a, b) => b.at - a.at);
  for (const [index, { name, at }] of backups.entries()) {
    if (index >= MAX_BACKUPS || Date.now() - at > RETENTION_MS) rmSync(path.join(directory, name));
  }
}
