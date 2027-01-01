import { and, asc, desc, eq, getTableColumns, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Executor } from "../db/client.ts";
import {
  aiSettings,
  auditLogs,
  codeSources,
  conditions,
  dosagePresets,
  institutions,
  medications,
  notifications,
  notificationSettings,
  oneTimeCodes,
  ownTimings,
  passkeys,
  prescriptionConditions,
  prescriptions,
  sessions,
  shareGrants,
  shareMailStops,
  shareNames,
  smtpSettings,
  timingSettings,
  totpFactors,
  units,
  users,
} from "../db/schema.ts";
import { deleteStockOf } from "./stock.ts";

/** `users` の 1 行。 */
export type UserRow = typeof users.$inferSelect;
/** `sessions` の 1 行。 */
export type SessionRow = typeof sessions.$inferSelect;
/** `totp_factors` の 1 行。 */
export type TotpRow = typeof totpFactors.$inferSelect;
/** 1 回だけ使えるコードの種類。 */
export type CodeKind = (typeof oneTimeCodes.$inferSelect)["kind"];

/** ログイン名を、大文字と小文字を区別しない形にそろえる（S-13）。 */
export function toLoginKey(loginName: string): string {
  return loginName.normalize("NFKC").toLowerCase();
}

/** アカウントが 1 つでもあるか。 */
export function hasUsers(db: Executor): boolean {
  return db.select({ id: users.id }).from(users).limit(1).get() !== undefined;
}

/** すべてのアカウントと、TOTP が有効かを、作った順に返す。 */
export function listUsers(db: Executor): { user: UserRow; totpEnabled: boolean }[] {
  return db
    .select({ user: users, confirmedAt: totpFactors.confirmedAt })
    .from(users)
    .leftJoin(totpFactors, eq(totpFactors.userId, users.id))
    .orderBy(asc(users.id))
    .all()
    .map(({ user, confirmedAt }) => ({ user, totpEnabled: confirmedAt !== null }));
}

/** ID で探す。 */
export function findUser(db: Executor, id: number): UserRow | undefined {
  return db.select().from(users).where(eq(users.id, id)).get();
}

/** ログイン名で探す。大文字と小文字は区別しない。 */
export function findUserByLoginName(db: Executor, loginName: string): UserRow | undefined {
  return db
    .select()
    .from(users)
    .where(eq(users.loginKey, toLoginKey(loginName)))
    .get();
}

/** 今使える管理者のうち、指定した人のほかに誰かいるか。 */
export function hasOtherAdministrator(db: Executor, id: number): boolean {
  const usable = and(eq(users.isAdmin, true), isNull(users.disabledAt), isNull(users.deletedAt), ne(users.id, id));
  return db.select({ id: users.id }).from(users).where(usable).limit(1).get() !== undefined;
}

/**
 * アカウントを作る。
 * @returns 作った行。見分けにくいログイン名があれば `undefined`
 */
export function insertUser(db: Executor, values: Omit<typeof users.$inferInsert, "loginKey">): UserRow | undefined {
  return db
    .insert(users)
    .values({ ...values, loginKey: toLoginKey(values.loginName) })
    .onConflictDoNothing({ target: users.loginKey })
    .returning()
    .get();
}

/** 指定した列だけを変える。ログイン名は変えられない。 */
export function updateUser(
  db: Executor,
  id: number,
  values: Partial<Omit<typeof users.$inferInsert, "loginName" | "loginKey">>,
): void {
  db.update(users).set(values).where(eq(users.id, id)).run();
}

/**
 * ログインの失敗の数を増やすか、減らす。
 * @returns 変えた後の数
 */
export function addFailedLogins(db: Executor, id: number, difference: 1 | -1): number {
  return db
    .update(users)
    .set({ failedLogins: sql`max(0, ${users.failedLogins} + ${difference})` })
    .where(eq(users.id, id))
    .returning({ failedLogins: users.failedLogins })
    .get()!.failedLogins;
}

/** セッションを保存する。ついでに、期限が切れたものを消す。 */
export function insertSession(db: Executor, values: typeof sessions.$inferInsert, oldest: SessionLimits): void {
  db.delete(sessions)
    .where(or(lt(sessions.createdAt, oldest.createdAt), lt(sessions.lastUsedAt, oldest.lastUsedAt)))
    .run();
  db.insert(sessions).values(values).run();
}

/** これより古いセッションを無効とする時点。 */
export interface SessionLimits {
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
}

/** 有効なセッションと利用者を返す。停止中か、削除したアカウントは返さない。 */
export function findSession(
  db: Executor,
  tokenHash: string,
  oldest: SessionLimits,
): { user: UserRow; session: SessionRow } | undefined {
  return db
    .select({ user: users, session: sessions })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        gt(sessions.createdAt, oldest.createdAt),
        gt(sessions.lastUsedAt, oldest.lastUsedAt),
        isNull(users.disabledAt),
        isNull(users.deletedAt),
      ),
    )
    .get();
}

/** セッションの、指定した列だけを変える。 */
export function updateSession(
  db: Executor,
  id: number,
  values: Partial<Pick<SessionRow, "lastUsedAt" | "verifiedAt">>,
): void {
  db.update(sessions).set(values).where(eq(sessions.id, id)).run();
}

/** 利用者の有効なセッションを、最後に使った順に返す。 */
export function listSessions(db: Executor, userId: number, oldest: SessionLimits): SessionRow[] {
  return db
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        gt(sessions.createdAt, oldest.createdAt),
        gt(sessions.lastUsedAt, oldest.lastUsedAt),
      ),
    )
    .orderBy(desc(sessions.lastUsedAt), desc(sessions.id))
    .all();
}

/**
 * 利用者のセッションを 1 つ消す。
 * @returns 消したか。ほかの人のセッションなら、消さずに `false` を返す
 */
export function deleteSession(db: Executor, userId: number, id: number): boolean {
  return (
    db
      .delete(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.userId, userId)))
      .run().changes > 0
  );
}

/**
 * 利用者のセッションをまとめて消す。
 * @param exceptId 残すセッション
 */
export function deleteUserSessions(db: Executor, userId: number, exceptId?: number): void {
  const others = exceptId === undefined ? undefined : ne(sessions.id, exceptId);
  db.delete(sessions)
    .where(and(eq(sessions.userId, userId), others))
    .run();
}

/** TOTP の設定を返す。登録の途中のものも返す。 */
export function findTotp(db: Executor, userId: number): TotpRow | undefined {
  return db.select().from(totpFactors).where(eq(totpFactors.userId, userId)).get();
}

/** 登録の途中の TOTP を保存する。有効なものがあるときは呼ばない。 */
export function startTotp(db: Executor, userId: number, secret: string): void {
  db.insert(totpFactors)
    .values({ userId, secret })
    .onConflictDoUpdate({
      target: totpFactors.userId,
      set: { secret, lastStep: 0 },
      setWhere: isNull(totpFactors.confirmedAt),
    })
    .run();
}

/**
 * コードが使われたことを記録する。
 * @returns 記録できたか。同時に送られた同じコードの 2 つ目では `false` になる
 */
export function markTotpStepUsed(db: Executor, userId: number, step: number): boolean {
  return (
    db
      .update(totpFactors)
      .set({ lastStep: step })
      .where(and(eq(totpFactors.userId, userId), lt(totpFactors.lastStep, step)))
      .run().changes > 0
  );
}

/** 登録の途中の TOTP を有効にする。 */
export function confirmTotp(db: Executor, userId: number, now: Date): void {
  db.update(totpFactors).set({ confirmedAt: now }).where(eq(totpFactors.userId, userId)).run();
}

/** TOTP と予備コードを消す。 */
export function deleteTotp(db: Executor, userId: number): void {
  db.delete(totpFactors).where(eq(totpFactors.userId, userId)).run();
  replaceCodes(db, userId, "backup", []);
}

/** ある種類のコードを、新しいものだけにする。 */
export function replaceCodes(db: Executor, userId: number, kind: CodeKind, hashes: readonly string[]): void {
  db.delete(oneTimeCodes)
    .where(and(eq(oneTimeCodes.userId, userId), eq(oneTimeCodes.kind, kind)))
    .run();
  for (const codeHash of hashes) db.insert(oneTimeCodes).values({ userId, kind, codeHash }).run();
}

/** ある種類のコードを持っているか。 */
export function hasCode(db: Executor, userId: number, kind: CodeKind): boolean {
  const owned = and(eq(oneTimeCodes.userId, userId), eq(oneTimeCodes.kind, kind));
  return db.select({ id: oneTimeCodes.id }).from(oneTimeCodes).where(owned).limit(1).get() !== undefined;
}

/**
 * コードを使い、消す。
 * @returns 正しいコードだったか
 */
export function consumeCode(db: Executor, userId: number, kind: CodeKind, codeHash: string): boolean {
  return (
    db
      .delete(oneTimeCodes)
      .where(and(eq(oneTimeCodes.userId, userId), eq(oneTimeCodes.kind, kind), eq(oneTimeCodes.codeHash, codeHash)))
      .run().changes > 0
  );
}

/** 履歴を足す。 */
export function insertAudit(db: Executor, values: typeof auditLogs.$inferInsert): number {
  return db.insert(auditLogs).values(values).returning({ id: auditLogs.id }).get().id;
}

/** 本人に関わる履歴を、操作した人のログイン名と一緒に、新しい順に返す。 */
export function listAudit(
  db: Executor,
  subjectId: number,
  limit: number,
): (typeof auditLogs.$inferSelect & { actorLoginName: string | null })[] {
  return db
    .select({ ...getTableColumns(auditLogs), actorLoginName: users.loginName })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorId))
    .where(eq(auditLogs.subjectId, subjectId))
    .orderBy(desc(auditLogs.id))
    .limit(limit)
    .all();
}

/** 指定した時点より古い履歴を消す。 */
export function deleteOldAudit(db: Executor, before: Date): void {
  db.delete(auditLogs).where(lt(auditLogs.at, before)).run();
}

/** 指定した時点より前に削除したアカウントの ID を返す。 */
export function listPurgeableUsers(db: Executor, before: Date): number[] {
  return db
    .select({ id: users.id })
    .from(users)
    .where(and(isNotNull(users.deletedAt), lt(users.deletedAt, before)))
    .all()
    .map(({ id }) => id);
}

/**
 * アカウントと、その人の記録をすべて消す。元に戻せない。
 * 利用者に関わる表を足したら、必ずここにも足す。漏れると、外部キー制約で失敗する。
 */
export function purgeUser(db: Executor, userId: number): void {
  const owned = db.select({ id: prescriptions.id }).from(prescriptions).where(eq(prescriptions.userId, userId));
  // 範囲と権限の行は、共有と一緒に消える。
  db.delete(shareGrants)
    .where(or(eq(shareGrants.ownerId, userId), eq(shareGrants.viewerId, userId)))
    .run();
  db.delete(shareNames)
    .where(or(eq(shareNames.ownerId, userId), eq(shareNames.viewerId, userId)))
    .run();
  db.delete(prescriptionConditions).where(inArray(prescriptionConditions.prescriptionId, owned)).run();
  db.delete(codeSources).where(eq(codeSources.userId, userId)).run();
  deleteStockOf(db, owned);
  db.delete(medications).where(inArray(medications.prescriptionId, owned)).run();
  db.delete(prescriptions).where(eq(prescriptions.userId, userId)).run();
  db.delete(conditions).where(eq(conditions.userId, userId)).run();
  db.delete(institutions).where(eq(institutions.userId, userId)).run();
  db.delete(units).where(eq(units.userId, userId)).run();
  db.delete(dosagePresets).where(eq(dosagePresets.userId, userId)).run();
  db.delete(ownTimings).where(eq(ownTimings.userId, userId)).run();
  db.delete(aiSettings).where(eq(aiSettings.userId, userId)).run();
  // 履歴を指すので、履歴より先に消す。この人の薬を、ほかの人に知らせた記録も残さない。
  db.delete(notifications)
    .where(or(eq(notifications.userId, userId), eq(notifications.ownerId, userId)))
    .run();
  db.delete(shareMailStops)
    .where(or(eq(shareMailStops.viewerId, userId), eq(shareMailStops.ownerId, userId)))
    .run();
  db.delete(notificationSettings).where(eq(notificationSettings.userId, userId)).run();
  db.delete(smtpSettings).where(eq(smtpSettings.userId, userId)).run();
  db.delete(timingSettings).where(eq(timingSettings.userId, userId)).run();
  db.delete(sessions).where(eq(sessions.userId, userId)).run();
  db.delete(totpFactors).where(eq(totpFactors.userId, userId)).run();
  db.delete(oneTimeCodes).where(eq(oneTimeCodes.userId, userId)).run();
  db.delete(passkeys).where(eq(passkeys.userId, userId)).run();
  db.delete(auditLogs).where(eq(auditLogs.subjectId, userId)).run();
  // ほかの人の履歴は残す。誰が操作したかだけが分からなくなる。
  db.update(auditLogs).set({ actorId: null }).where(eq(auditLogs.actorId, userId)).run();
  db.delete(users).where(eq(users.id, userId)).run();
}
