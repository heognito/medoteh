import { and, asc, eq, lt } from "drizzle-orm";
import type { Executor } from "../db/client.ts";
import { passkeys } from "../db/schema.ts";

/** `passkeys` の 1 行。 */
export type PasskeyRow = typeof passkeys.$inferSelect;

/** 本人のパスキーを指す条件。ほかの人のものを指しても、見つからないようにする。 */
const ownedBy = (userId: number, id: number) => and(eq(passkeys.id, id), eq(passkeys.userId, userId));

/** 利用者のパスキーを、登録した順に返す。 */
export function listPasskeys(db: Executor, userId: number): PasskeyRow[] {
  return db.select().from(passkeys).where(eq(passkeys.userId, userId)).orderBy(asc(passkeys.id)).all();
}

/**
 * パスキーを足す。
 * @returns 足したか。同じ ID のものがあれば、足さずに `false` を返す
 */
export function insertPasskey(db: Executor, values: typeof passkeys.$inferInsert): boolean {
  return db.insert(passkeys).values(values).onConflictDoNothing().run().changes > 0;
}

/** 端末が付けた ID で探す。 */
export function findPasskey(db: Executor, credentialId: string): PasskeyRow | undefined {
  return db.select().from(passkeys).where(eq(passkeys.credentialId, credentialId)).get();
}

/**
 * 使ったことを記録する。
 * @param signCount 端末が数えた回数。数えない端末では 0
 * @returns 記録できたか。その間に消されたか、同時に使われて回数が進んでいれば `false`
 */
export function markPasskeyUsed(db: Executor, id: number, signCount: number, now: Date): boolean {
  const advanced = signCount === 0 ? eq(passkeys.signCount, 0) : lt(passkeys.signCount, signCount);
  return (
    db
      .update(passkeys)
      .set({ signCount, lastUsedAt: now })
      .where(and(eq(passkeys.id, id), advanced))
      .run().changes > 0
  );
}

/**
 * 名前を変える。
 * @returns 変えたか。本人のものでなければ `false`
 */
export function renamePasskey(db: Executor, userId: number, id: number, name: string): boolean {
  return db.update(passkeys).set({ name }).where(ownedBy(userId, id)).run().changes > 0;
}

/**
 * パスキーを消す。
 * @returns 消したか。本人のものでなければ `false`
 */
export function deletePasskey(db: Executor, userId: number, id: number): boolean {
  return db.delete(passkeys).where(ownedBy(userId, id)).run().changes > 0;
}
