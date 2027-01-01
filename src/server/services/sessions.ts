import { createHash, randomBytes } from "node:crypto";
import type { z } from "zod";
import {
  SHARED_RECORD_ACTIONS,
  type AUDIT_ACTIONS,
  type deviceListSchema,
  type historySchema,
  type Session,
} from "../../contract/account.ts";
import { limitAttempts } from "../attempt-limiter.ts";
import { loadConfig } from "../config.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { verifyPassword } from "../password.ts";
import { findNotificationSettings } from "../repositories/notification-settings.ts";
import { insertNotification } from "../repositories/notifications.ts";
import { listPasskeys } from "../repositories/passkeys.ts";
import * as repository from "../repositories/users.ts";
import type { RequestOrigin } from "../request-origin.ts";
import { APP_VERSION } from "../version.ts";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** ログインからの最長の期間（S-10）。 */
const MAX_AGE_MS = 90 * DAY_MS;
/** 使わないまま保てる期間。 */
const MAX_IDLE_MS = 14 * DAY_MS;
/** 本人確認が有効な時間。 */
const VERIFICATION_MS = 10 * MINUTE_MS;
/** 最後に使った時点を書き込む間隔。要求のたびに書くと、読むだけの操作でも DB を変えてしまう。 */
const TOUCH_INTERVAL_MS = 5 * MINUTE_MS;
/** 画面に出す履歴の数。 */
const HISTORY_LIMIT = 100;

/** Cookie の有効期間（秒）。使わない期間の判定は、サーバーで行う。 */
export const SESSION_SECONDS = MAX_AGE_MS / 1000;

/** ログイン中の利用者と、使っているセッション。 */
export interface Login {
  readonly user: repository.UserRow;
  readonly session: repository.SessionRow;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** 今の時点で有効とみなす、最も古い時点を求める。 */
function sessionLimits(): repository.SessionLimits {
  const now = Date.now();
  return { createdAt: new Date(now - MAX_AGE_MS), lastUsedAt: new Date(now - MAX_IDLE_MS) };
}

/** 本人にメールで知らせる操作（S-12）。他人が行ったときに、本人の守りか権限が変わるものに限る。 */
const MAILED_ACTIONS: ReadonlySet<(typeof AUDIT_ACTIONS)[number]> = new Set([
  "login",
  "locked",
  "password_changed",
  "password_reset",
  "totp_enabled",
  "totp_disabled",
  "backup_codes_issued",
  "recovery_code_issued",
  "passkey_added",
  "passkey_removed",
  "account_disabled",
  "account_deleted",
  "administrator_granted",
  "administrator_revoked",
  // 盗まれた端末から共有を足されると、ログアウトさせた後も記録を見られ続ける。
  "share_created",
  "share_changed",
]);

/**
 * 操作を履歴に残す（S-11）。本人が通知を ON にしていれば、知らせるものに加える。送るのは定期処理が行う。
 * @param actorId 操作した人。分からなければ `null`
 * @param subjectId 操作の対象になった人
 */
export function audit(
  db: Executor,
  action: (typeof AUDIT_ACTIONS)[number],
  actorId: number | null,
  subjectId: number,
  origin: RequestOrigin,
): void {
  const at = new Date();
  const auditId = repository.insertAudit(db, { at, action, actorId, subjectId, ...origin });
  if (MAILED_ACTIONS.has(action) && findNotificationSettings(db, subjectId)?.enabledAt) {
    insertNotification(db, { userId: subjectId, kind: "account", auditId, dueAt: at, nextAttemptAt: at });
  }
}

const isSharedAction = (action: string) => (SHARED_RECORD_ACTIONS as readonly string[]).includes(action);

/**
 * 共有の相手が記録に行った操作を、持ち主の履歴に残す（S-37）。本人の操作では何もしない。
 * 持ち主に、相手の接続元と端末は見せない。
 */
export function auditShared(
  db: Executor,
  action: (typeof SHARED_RECORD_ACTIONS)[number],
  viewerId: number,
  ownerId: number,
): void {
  if (viewerId !== ownerId) audit(db, action, viewerId, ownerId, { address: "", device: "" });
}

/** 新しいセッションを作り、Cookie に入れるトークンを返す。 */
export function startSession(db: Executor, userId: number, origin: RequestOrigin): string {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  repository.insertSession(
    db,
    {
      tokenHash: hashToken(token),
      userId,
      device: origin.device,
      createdAt: now,
      lastUsedAt: now,
      verifiedAt: now,
    },
    sessionLimits(),
  );
  return token;
}

/** Cookie のトークンから、ログイン中の利用者を探す。無効なら `undefined`。 */
export function authenticate(token: string | undefined): Login | undefined {
  if (!token) return undefined;
  const login = repository.findSession(getDatabase(), hashToken(token), sessionLimits());
  if (login && Date.now() - login.session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    repository.updateSession(getDatabase(), login.session.id, { lastUsedAt: new Date() });
  }
  return login;
}

/** 復旧コードを受け取る必要があるか（S-15）。 */
function needsRecoveryCode(userId: number): boolean {
  return loadConfig().recoveryCodeRequired && !repository.hasCode(getDatabase(), userId, "recovery");
}

/** 画面が最初に表示するものを決めるための、ログインの状態を返す。 */
export function describeSession(login: Login | undefined): Session {
  const db = getDatabase();
  if (!login) return { state: repository.hasUsers(db) ? "anonymous" : "setup", user: null, version: null };
  const { id, loginName, isAdmin, passwordWasReset, mustChangePassword } = login.user;
  const {
    theme,
    appearance,
    accountLayout,
    locale,
    timeZone,
    timeZoneAuto,
    previousTimeZone,
    manualStock,
    overdueMinutes,
    todayOrder,
  } = login.user;
  return {
    state: "authenticated",
    version: APP_VERSION,
    user: {
      id,
      loginName,
      isAdmin,
      passwordWasReset,
      mustChangePassword,
      needsRecoveryCode: needsRecoveryCode(id),
      recoveryCodeRequired: loadConfig().recoveryCodeRequired,
      totpEnabled: Boolean(repository.findTotp(db, id)?.confirmedAt),
      passkeyDomains: [...new Set(listPasskeys(db, id).map(({ domain }) => domain))],
      display: { theme, appearance, accountLayout },
      locale,
      timeZone: { name: timeZone, auto: timeZoneAuto, previous: previousTimeZone },
      stock: { manual: manualStock, overdueMinutes },
      today: { order: todayOrder },
      closeDoses: { confirm: login.user.confirmCloseDoses },
      holder: { name: login.user.holderName },
    },
  };
}

/**
 * 重要な操作の前に、最近の本人確認があったかを調べる（S-10）。
 * @throws {AppError} `reauthentication_required`
 */
export function assertRecentlyVerified({ session }: Login): void {
  if (Date.now() - session.verifiedAt.getTime() > VERIFICATION_MS) throw new AppError("reauthentication_required");
}

/**
 * ログイン中の人のパスワードを確かめる。盗まれたセッションからの総当たりは、回数で止める。
 * アカウントの停止には数えない。本人の端末が盗まれたときに、本人まで締め出さないためである。
 * @throws {AppError} `wrong_credentials`、`too_many_attempts`
 */
export async function checkOwnPassword(user: repository.UserRow, password: string): Promise<void> {
  const matches = () => verifyPassword(password, user.passwordHash);
  if (!(await limitAttempts(`own-password:${user.id}`, 5, matches))) throw new AppError("wrong_credentials");
}

/** パスワードで本人確認をやり直し、その時点を記録する。 */
export async function verifyAgain({ user, session }: Login, password: string): Promise<void> {
  await checkOwnPassword(user, password);
  repository.updateSession(getDatabase(), session.id, { verifiedAt: new Date() });
}

/** ログアウトする。 */
export function logOut(login: Login | undefined, origin: RequestOrigin): void {
  if (!login) return;
  repository.deleteSession(getDatabase(), login.user.id, login.session.id);
  audit(getDatabase(), "logout", login.user.id, login.user.id, origin);
}

/** ログイン中の端末を返す。 */
export function listDevices({ user, session }: Login): z.infer<typeof deviceListSchema> {
  return {
    devices: repository.listSessions(getDatabase(), user.id, sessionLimits()).map((row) => ({
      id: row.id,
      device: row.device,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt.toISOString(),
      current: row.id === session.id,
    })),
  };
}

/**
 * 自分の端末を 1 台ログアウトさせる。
 * @throws {AppError} 自分の端末でなければ `not_found`
 */
export function revokeDevice({ user }: Login, id: number, origin: RequestOrigin): void {
  if (!repository.deleteSession(getDatabase(), user.id, id)) throw new AppError("not_found");
  audit(getDatabase(), "logout", user.id, user.id, origin);
}

/** 今の端末のほかを、すべてログアウトさせる。 */
export function revokeOtherDevices({ user, session }: Login, origin: RequestOrigin): void {
  repository.deleteUserSessions(getDatabase(), user.id, session.id);
  audit(getDatabase(), "logout", user.id, user.id, origin);
}

/** 自分に関わる操作の履歴を返す。 */
export function listHistory({ user }: Login): z.infer<typeof historySchema> {
  return {
    entries: repository.listAudit(getDatabase(), user.id, HISTORY_LIMIT).map((entry) => ({
      id: entry.id,
      at: entry.at.toISOString(),
      action: entry.action,
      // 「管理者による操作」と見せるので、相手が共有を外したことは含めない。
      byOther:
        entry.action !== "share_left" &&
        !isSharedAction(entry.action) &&
        entry.actorId !== null &&
        entry.actorId !== user.id,
      ...(isSharedAction(entry.action) && { by: entry.actorLoginName }),
      address: entry.address,
      device: entry.device,
    })),
  };
}
