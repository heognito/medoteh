import { randomBytes } from "node:crypto";
import type { z } from "zod";
import {
  PASSWORD_MIN_LENGTH,
  type changePasswordInputSchema,
  type CloseDosesSettings,
  type Holder,
  type displaySchema,
  type issuedCodesSchema,
  type localeSchema,
  type loginInputSchema,
  type setupInputSchema,
  type StockSettings,
  type TodaySettings,
  type TimeZone,
  type totpSetupSchema,
} from "../../contract/account.ts";
import { isSameClock } from "../../domain/schedule.ts";
import { limitAttempts } from "../attempt-limiter.ts";
import { createOneTimeCode, createTotpSecret, hashCode, matchTotp, normalizeCode } from "../codes.ts";
import { loadConfig } from "../config.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { isWeakPassword } from "../password-rules.ts";
import { hashPassword, verifyPassword } from "../password.ts";
import * as repository from "../repositories/users.ts";
import { addressGroup, type RequestOrigin } from "../request-origin.ts";
import { seal, unseal } from "../secret-box.ts";
import { discardSetupCode, matchesSetupCode } from "../setup-code.ts";
import { audit, checkOwnPassword, startSession, type Login } from "./sessions.ts";
import { settleUser, startManualStock } from "./stock.ts";
import { holdCloseDoses } from "./travel.ts";

/** 続けて失敗すると、アカウントを停止する回数（S-07）。 */
export const MAX_FAILED_LOGINS = 10;

/** 1 つの接続元から、1 分の間に失敗してよい回数。家族が同じ IP アドレスを使うので、少し多めにする。 */
const MAX_FAILURES_PER_ADDRESS = 20;

const BACKUP_CODE_COUNT = 10;

/** 存在しないログイン名でも同じ時間がかかるように、代わりに確かめるハッシュ。 */
let decoyHash: Promise<string> | undefined;

/** TOTP の鍵の暗号文を、本人の行だけで使えるようにするための文字列。 */
const totpContext = (userId: number) => `totp:${userId}`;

/**
 * 推測されやすいパスワードを断る。
 * @throws {AppError} `weak_password`
 */
export function assertStrongPassword(password: string, loginName: string): void {
  if (isWeakPassword(password, loginName)) throw new AppError("weak_password");
}

/**
 * 最初の管理者を作り、ログインする。
 * @returns Cookie に入れるトークン
 * @throws {AppError} `already_set_up`、`wrong_setup_code`、`weak_password`、`too_many_attempts`
 */
export async function setUpAdministrator(
  input: z.infer<typeof setupInputSchema>,
  origin: RequestOrigin,
): Promise<string> {
  const db = getDatabase();
  if (repository.hasUsers(db)) throw new AppError("already_set_up");
  const matches = async () => matchesSetupCode(input.code);
  if (!(await limitAttempts(`setup:${addressGroup(origin.address)}`, 5, matches))) {
    throw new AppError("wrong_setup_code");
  }
  assertStrongPassword(input.password, input.loginName);
  const passwordHash = await hashPassword(input.password);
  return db.transaction(
    (tx) => {
      // ハッシュを待つ間に、別の要求が作り終えているかもしれないので、もう一度確かめる。
      if (repository.hasUsers(tx)) throw new AppError("already_set_up");
      const now = new Date();
      const user = repository.insertUser(tx, {
        loginName: input.loginName,
        passwordHash,
        isAdmin: true,
        activatedAt: now,
        createdAt: now,
      })!;
      discardSetupCode();
      audit(tx, "account_created", user.id, user.id, origin);
      return startSession(tx, user.id, origin);
    },
    { behavior: "immediate" },
  );
}

/**
 * 2 要素認証のコードを確かめる。TOTP と予備コードのどちらでもよい。
 * @returns 正しく、まだ使われていなければ `true`。使ったことも記録する
 */
function consumeSecondFactor(db: Executor, totp: repository.TotpRow, input: string): boolean {
  const code = normalizeCode(input);
  if (/^\d{6}$/.test(code)) {
    const step = matchTotp(unseal(totp.secret, totpContext(totp.userId)), code, totp.lastStep);
    return step !== undefined && repository.markTotpStepUsed(db, totp.userId, step);
  }
  return repository.consumeCode(db, totp.userId, "backup", hashCode(code));
}

/**
 * ログインする。
 *
 * 失敗の数は、確かめる前に増やしておく。後から数えると、同時に送れば上限をすり抜けられる。
 * アカウントがないこと、停止していること、削除されていることは、どれも `wrong_credentials` とし、区別して伝えない。
 * @returns Cookie に入れるトークン
 * @throws {AppError} `wrong_credentials`、`too_many_attempts`。
 *   パスワードが正しく、2 要素認証のコードがなければ `second_factor_required`
 */
export async function logIn(input: z.infer<typeof loginInputSchema>, origin: RequestOrigin): Promise<string> {
  const db = getDatabase();
  let token: string | undefined;
  let codeMissing = false;

  const succeeded = await limitAttempts(`login:${addressGroup(origin.address)}`, MAX_FAILURES_PER_ADDRESS, async () => {
    const found = repository.findUserByLoginName(db, input.loginName);
    const user =
      found && !found.disabledAt && !found.deletedAt && found.failedLogins < MAX_FAILED_LOGINS ? found : undefined;
    const failures = user && repository.addFailedLogins(db, user.id, 1);

    // 使えないアカウントでも計算し、応答の時間から存在を知られないようにする。
    decoyHash ??= hashPassword(randomBytes(16).toString("hex"));
    const matches = await verifyPassword(input.password, user?.passwordHash ?? (await decoyHash));
    if (!user) return false;

    return db.transaction(
      (tx) => {
        const totp = repository.findTotp(tx, user.id);
        if (matches && totp?.confirmedAt && input.code === undefined) {
          // パスワードは正しいので失敗に数えない。成功ともみなさず、それまでの失敗の数は残す。
          repository.addFailedLogins(tx, user.id, -1);
          codeMissing = true;
          return true;
        }
        if (!matches || (totp?.confirmedAt && !consumeSecondFactor(tx, totp, input.code!))) {
          audit(tx, "login_failed", null, user.id, origin);
          if (failures === MAX_FAILED_LOGINS) audit(tx, "locked", null, user.id, origin);
          return false;
        }
        // パスワードを確かめる間に停止、削除、再設定されていたら、古い情報でログインさせない。
        const latest = repository.findUser(tx, user.id);
        if (!latest || latest.disabledAt || latest.deletedAt || latest.passwordHash !== user.passwordHash) return false;
        repository.updateUser(tx, user.id, {
          failedLogins: 0,
          // 前の規則で決めた短いパスワードは、平文が分かるこの時にだけ見つけられる。
          ...(input.password.length < PASSWORD_MIN_LENGTH && { mustChangePassword: true }),
        });
        audit(tx, "login", user.id, user.id, origin);
        token = startSession(tx, user.id, origin);
        return true;
      },
      { behavior: "immediate" },
    );
  });
  if (codeMissing) throw new AppError("second_factor_required");
  if (!succeeded || token === undefined) throw new AppError("wrong_credentials");
  return token;
}

/**
 * 自分のパスワードを変える。盗まれたセッションを残さないよう、ほかの端末もログアウトさせる。
 * @returns 今の端末で使い続けるための、新しいトークン
 * @throws {AppError} `wrong_credentials`、`weak_password`、`too_many_attempts`
 */
export async function changePassword(
  { user }: Login,
  input: z.infer<typeof changePasswordInputSchema>,
  origin: RequestOrigin,
): Promise<string> {
  await checkOwnPassword(user, input.currentPassword);
  assertStrongPassword(input.newPassword, user.loginName);
  // 管理者が決めたパスワードを、そのまま使い続けさせない。
  if (input.newPassword === input.currentPassword) throw new AppError("weak_password");
  const passwordHash = await hashPassword(input.newPassword);
  return getDatabase().transaction(
    (tx) => {
      repository.updateUser(tx, user.id, {
        passwordHash,
        passwordWasReset: false,
        mustChangePassword: false,
        activatedAt: user.activatedAt ?? new Date(),
      });
      repository.deleteUserSessions(tx, user.id);
      audit(tx, "password_changed", user.id, user.id, origin);
      return startSession(tx, user.id, origin);
    },
    { behavior: "immediate" },
  );
}

/** 自分の画面のテーマ、明るさ、設定の見せ方を変える。 */
export function changeDisplay(
  { user }: Login,
  { theme, appearance, accountLayout }: z.infer<typeof displaySchema>,
): void {
  repository.updateUser(getDatabase(), user.id, { theme, appearance, accountLayout });
}

/** 自分の画面の言語を変える。 */
export function changeLocale({ user }: Login, { locale }: z.infer<typeof localeSchema>): void {
  repository.updateUser(getDatabase(), user.id, { locale });
}

/** 自分のタイムゾーンと、その決め方を変える。 */
export function changeTimeZone({ user }: Login, { name, auto }: TimeZone): void {
  getDatabase().transaction(
    (tx) => {
      // 過ぎた回が、移った先の時刻で計算されないようにする。
      const now = new Date();
      settleUser(tx, user.id, now);
      const { timeZone } = repository.findUser(tx, user.id)!;
      const moved = !isSameClock(timeZone, name, now);
      repository.updateUser(tx, user.id, {
        timeZone: name,
        timeZoneAuto: auto,
        ...(moved && { previousTimeZone: timeZone, timeZoneChangedAt: now }),
      });
      if (moved) holdCloseDoses(tx, user.id, now);
    },
    { behavior: "immediate" },
  );
}

/** 残量の管理のしかたを変える。手動の管理を ON にするたびに、手動の残量を自動の残量に合わせる（ADR-0013）。 */
export function changeStockSettings({ user }: Login, { manual, overdueMinutes }: StockSettings): void {
  getDatabase().transaction(
    (tx) => {
      repository.updateUser(tx, user.id, { overdueMinutes });
      // 待つ時間だけを変えたときや、同じ設定を 2 度送られたときに、数えた残量を捨てない。
      if (repository.findUser(tx, user.id)!.manualStock === manual) return;
      const now = new Date();
      settleUser(tx, user.id, now);
      repository.updateUser(tx, user.id, { manualStock: manual });
      if (manual) startManualStock(tx, user.id, now);
    },
    { behavior: "immediate" },
  );
}

/** 自分の「今日」の画面の見せ方を変える。 */
export function changeTodaySettings({ user }: Login, { order }: TodaySettings): void {
  repository.updateUser(getDatabase(), user.id, { todayOrder: order });
}

/** 移った後に、近すぎる回を確かめるかを変える。次に飲む時刻が変わるときから使う。もう聞いている回は、答えるまで残す。 */
export function changeCloseDosesSettings({ user }: Login, { confirm }: CloseDosesSettings): void {
  repository.updateUser(getDatabase(), user.id, { confirmCloseDoses: confirm });
}

/** 手帳の持ち主の氏名を覚えるか、忘れる（R-26）。 */
export function changeHolder({ user }: Login, { name }: Holder): void {
  repository.updateUser(getDatabase(), user.id, { holderName: name });
}

/** 管理者による変更を、本人が確認したことにする。 */
export function acknowledgePasswordReset({ user }: Login): void {
  repository.updateUser(getDatabase(), user.id, { passwordWasReset: false });
}

/**
 * TOTP の登録を始める。コードを確かめるまでは、ログインに使わない。
 * @throws {AppError} すでに有効なら `forbidden`
 */
export function startTotp({ user }: Login): z.infer<typeof totpSetupSchema> {
  const db = getDatabase();
  if (repository.findTotp(db, user.id)?.confirmedAt) throw new AppError("forbidden");
  const secret = createTotpSecret();
  repository.startTotp(db, user.id, seal(secret, totpContext(user.id)));
  const label = encodeURIComponent(`medoteh:${user.loginName}`);
  return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=medoteh` };
}

/** 予備コードを作り直し、平文を返す。 */
function issueBackupCodes(db: Executor, userId: number, origin: RequestOrigin): z.infer<typeof issuedCodesSchema> {
  const codes = Array.from({ length: BACKUP_CODE_COUNT }, () => createOneTimeCode(3));
  repository.replaceCodes(db, userId, "backup", codes.map(hashCode));
  audit(db, "backup_codes_issued", userId, userId, origin);
  return { codes };
}

/**
 * 認証アプリのコードを確かめ、TOTP を有効にする。
 * @returns 予備コード
 * @throws {AppError} 登録を始めていなければ `not_found`。コードが違えば `wrong_credentials`
 */
export async function confirmTotp(
  { user }: Login,
  code: string,
  origin: RequestOrigin,
): Promise<z.infer<typeof issuedCodesSchema>> {
  const db = getDatabase();
  const totp = repository.findTotp(db, user.id);
  if (!totp || totp.confirmedAt) throw new AppError("not_found");
  const matches = async () => /^\d{6}$/.test(normalizeCode(code)) && consumeSecondFactor(db, totp, code);
  if (!(await limitAttempts(`totp:${user.id}`, 5, matches))) throw new AppError("wrong_credentials");
  return db.transaction((tx) => {
    repository.confirmTotp(tx, user.id, new Date());
    audit(tx, "totp_enabled", user.id, user.id, origin);
    return issueBackupCodes(tx, user.id, origin);
  });
}

/** TOTP をやめる。 */
export function disableTotp({ user }: Login, origin: RequestOrigin): void {
  getDatabase().transaction((tx) => {
    repository.deleteTotp(tx, user.id);
    audit(tx, "totp_disabled", user.id, user.id, origin);
  });
}

/**
 * 予備コードを作り直す。前のコードは使えなくなる。
 * @throws {AppError} TOTP が有効でなければ `forbidden`
 */
export function renewBackupCodes({ user }: Login, origin: RequestOrigin): z.infer<typeof issuedCodesSchema> {
  return getDatabase().transaction((tx) => {
    if (!repository.findTotp(tx, user.id)?.confirmedAt) throw new AppError("forbidden");
    return issueBackupCodes(tx, user.id, origin);
  });
}

/**
 * 復旧コードを作り、平文を返す（S-15）。前のコードは使えなくなる。
 * @throws {AppError} 復旧コードを使わない設定なら `forbidden`
 */
export function issueRecoveryCode({ user }: Login, origin: RequestOrigin): z.infer<typeof issuedCodesSchema> {
  if (!loadConfig().recoveryCodeRequired) throw new AppError("forbidden");
  const code = createOneTimeCode(5);
  getDatabase().transaction((tx) => {
    repository.replaceCodes(tx, user.id, "recovery", [hashCode(code)]);
    audit(tx, "recovery_code_issued", user.id, user.id, origin);
  });
  return { codes: [code] };
}

/**
 * アカウントを削除する。すぐに使えなくなり、30 日後に記録も消える（R-47）。
 * @param actorId 操作した人
 * @param subjectId 削除する人
 * @throws {AppError} `not_found`、`last_administrator`
 */
export function deleteAccount(actorId: number, subjectId: number, origin: RequestOrigin): void {
  getDatabase().transaction(
    (tx) => {
      const target = repository.findUser(tx, subjectId);
      if (!target || target.deletedAt) throw new AppError("not_found");
      if (target.isAdmin && !repository.hasOtherAdministrator(tx, subjectId)) throw new AppError("last_administrator");
      const now = new Date();
      settleUser(tx, subjectId, now);
      repository.updateUser(tx, subjectId, { deletedAt: now });
      repository.deleteUserSessions(tx, subjectId);
      audit(tx, "account_deleted", actorId, subjectId, origin);
    },
    { behavior: "immediate" },
  );
}
