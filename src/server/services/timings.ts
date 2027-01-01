import type { OwnTiming, OwnTimingInput, Timings, TimingSettingsInput } from "../../contract/timing.ts";
import { toDayTime } from "../../domain/timing.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import * as repository from "../repositories/timings.ts";
import { requireReceived } from "./shares.ts";
import { settleUser } from "./stock.ts";

/** 保存した行を応答の形に直す。 */
const present = ({ id, name, icon, time }: repository.OwnTimingRow): OwnTiming => ({ id, name, icon, time });

/**
 * 服用の時刻の設定と、足した時刻を返す。ほかの人の手帳では、予定を見せてもらっている人にだけ返す。
 * @param ownerId 手帳の持ち主。省略すると自分の設定
 * @throws {AppError} 今見られる共有がなければ `not_found`、予定を見る権限がなければ `forbidden`
 */
export function getTimings(viewerId: number, ownerId = viewerId): Timings {
  const db = getDatabase();
  if (ownerId !== viewerId) {
    const grants = requireReceived(db, viewerId, ownerId);
    if (!grants.some(({ permissions }) => permissions.schedule)) throw new AppError("forbidden");
  }
  const { times, offsets, overrides, dayEnd } = repository.findTimingSettings(db, ownerId);
  // 前の日の分になる深夜の時刻は、最後に並べる。
  const own = repository.listOwnTimings(db, ownerId).map((row) => ({ row, at: toDayTime(row.time, dayEnd) }));
  return {
    settings: { times, offsets, overrides: [...overrides], dayEnd },
    own: own.sort((a, b) => a.at.localeCompare(b.at)).map(({ row }) => present(row)),
  };
}

/** 自分の、服用の時刻の設定を変える（R-11）。 */
export function changeTimingSettings(userId: number, settings: TimingSettingsInput): void {
  getDatabase().transaction(
    (tx) => {
      // 時刻の変更は、これからの回だけに効かせる。
      settleUser(tx, userId, new Date());
      repository.saveTimingSettings(tx, userId, settings);
    },
    { behavior: "immediate" },
  );
}

/**
 * 同じ名前の時刻が、ほかにないことを確かめる。
 * @param exceptId 変えている時刻の ID
 * @throws {AppError} `timing_name_taken`
 */
function assertNameFree(db: Executor, userId: number, name: string, exceptId?: number): void {
  const existing = repository.findOwnTimingByName(db, userId, name);
  if (existing && existing.id !== exceptId) throw new AppError("timing_name_taken");
}

/**
 * 自分が足した時刻であることを確かめる。
 * @throws {AppError} `not_found`。ほかの人の時刻も、存在しないものと区別しない
 */
function assertOwned(db: Executor, userId: number, id: number): void {
  if (!repository.findOwnTiming(db, userId, id)) throw new AppError("not_found");
}

/**
 * 自分の時刻を足す（R-11）。
 * @throws {AppError} `timing_name_taken`
 */
export function createOwnTiming(userId: number, input: OwnTimingInput): OwnTiming {
  return getDatabase().transaction(
    (tx) => {
      assertNameFree(tx, userId, input.name);
      return present(repository.insertOwnTiming(tx, userId, input));
    },
    { behavior: "immediate" },
  );
}

/**
 * 自分の時刻を変える。使っている薬の時刻も変わる。
 * @throws {AppError} `not_found`、`timing_name_taken`
 */
export function updateOwnTiming(userId: number, id: number, input: OwnTimingInput): void {
  getDatabase().transaction(
    (tx) => {
      assertOwned(tx, userId, id);
      assertNameFree(tx, userId, input.name, id);
      settleUser(tx, userId, new Date());
      repository.updateOwnTiming(tx, id, input);
    },
    { behavior: "immediate" },
  );
}

/**
 * 自分の時刻を消す。
 * @throws {AppError} `not_found`。使っている薬か、保存した用法があれば `timing_in_use`
 */
export function deleteOwnTiming(userId: number, id: number): void {
  getDatabase().transaction(
    (tx) => {
      assertOwned(tx, userId, id);
      // いつ飲むかが分からなくなるので、使っている時刻は消させない。
      if (repository.isOwnTimingUsed(tx, id)) throw new AppError("timing_in_use");
      repository.deleteOwnTiming(tx, id);
    },
    { behavior: "immediate" },
  );
}
