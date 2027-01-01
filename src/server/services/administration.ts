import type { z } from "zod";
import type { createUserInputSchema, managedUserListSchema, updateUserInputSchema } from "../../contract/account.ts";
import { limitAttempts } from "../attempt-limiter.ts";
import { hashCode } from "../codes.ts";
import { loadConfig } from "../config.ts";
import { getDatabase } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { hashPassword } from "../password.ts";
import { listTrackedMedications } from "../repositories/stock.ts";
import * as repository from "../repositories/users.ts";
import type { RequestOrigin } from "../request-origin.ts";
import { assertStrongPassword, MAX_FAILED_LOGINS } from "./accounts.ts";
import { RETENTION_MS } from "./purge.ts";
import { audit, type Login } from "./sessions.ts";
import { skipPausedDoses } from "./stock.ts";

/** 管理者のために、すべてのアカウントを返す。 */
export function listAccounts(): z.infer<typeof managedUserListSchema> {
  return {
    users: repository.listUsers(getDatabase()).map(({ user, totpEnabled }) => ({
      id: user.id,
      loginName: user.loginName,
      isAdmin: user.isAdmin,
      disabled: user.disabledAt !== null,
      locked: user.failedLogins >= MAX_FAILED_LOGINS,
      totpEnabled,
      purgeAt: user.deletedAt && new Date(user.deletedAt.getTime() + RETENTION_MS).toISOString(),
    })),
    recoveryCodeRequired: loadConfig().recoveryCodeRequired,
  };
}

/**
 * アカウントを作る（R-40）。管理者が決めたパスワードは、本人が最初のログインで変える。
 * @throws {AppError} `login_name_taken`、`weak_password`
 */
export async function createAccount(
  { user: administrator }: Login,
  input: z.infer<typeof createUserInputSchema>,
  origin: RequestOrigin,
): Promise<void> {
  assertStrongPassword(input.password, input.loginName);
  const passwordHash = await hashPassword(input.password);
  getDatabase().transaction((tx) => {
    const user = repository.insertUser(tx, {
      loginName: input.loginName,
      passwordHash,
      mustChangePassword: true,
      createdAt: new Date(),
    });
    if (!user) throw new AppError("login_name_taken");
    audit(tx, "account_created", administrator.id, user.id, origin);
  });
}

/**
 * 管理者として、ほかの人のアカウントを変える。
 *
 * 自分自身は対象にできない。操作している管理者が必ず残るので、管理者がいなくなることもない。
 * @throws {AppError} `not_found`、`forbidden`、`weak_password`、`recovery_code_required`、`too_many_attempts`
 */
export async function updateAccount(
  { user: administrator }: Login,
  id: number,
  input: z.infer<typeof updateUserInputSchema>,
  origin: RequestOrigin,
): Promise<void> {
  if (id === administrator.id) throw new AppError("forbidden");
  const db = getDatabase();
  const target = repository.findUser(db, id);
  if (!target) throw new AppError("not_found");
  if (input.password !== undefined) assertStrongPassword(input.password, target.loginName);
  const passwordHash = input.password === undefined ? undefined : await hashPassword(input.password);
  const { recoveryCode } = input;

  /** 変更をまとめて行う。復旧コードが必要なのに正しくなければ、何も変えずに `false` を返す。 */
  const apply = () =>
    db.transaction(
      (tx) => {
        const current = repository.findUser(tx, id);
        if (!current) throw new AppError("not_found");
        const takesOver = passwordHash !== undefined || input.removeTotp === true;
        // 一度も使っていないアカウントには、守る記録がまだない。本人もコードを受け取っていないので求めない。
        const codeRequired = takesOver && loadConfig().recoveryCodeRequired && current.activatedAt !== null;
        if (codeRequired && !repository.consumeCode(tx, id, "recovery", hashCode(recoveryCode ?? ""))) return false;

        const record = (action: Parameters<typeof audit>[1]) => audit(tx, action, administrator.id, id, origin);
        if (input.disabled !== undefined && input.disabled !== (current.disabledAt !== null)) {
          repository.updateUser(tx, id, { disabledAt: input.disabled ? new Date() : null });
          record(input.disabled ? "account_disabled" : "account_enabled");
        }
        if (input.isAdmin !== undefined && input.isAdmin !== current.isAdmin) {
          repository.updateUser(tx, id, { isAdmin: input.isAdmin });
          record(input.isAdmin ? "administrator_granted" : "administrator_revoked");
        }
        if (input.unlock) {
          repository.updateUser(tx, id, { failedLogins: 0 });
          record("account_unlocked");
        }
        if (input.restore && current.deletedAt) {
          repository.updateUser(tx, id, { deletedAt: null });
          // 削除していた間は、予定を止めていた。
          skipPausedDoses(
            tx,
            listTrackedMedications(tx, id).map((medication) => medication.id),
            new Date(),
          );
          record("account_restored");
        }
        if (input.removeTotp) {
          repository.deleteTotp(tx, id);
          repository.updateUser(tx, id, { passwordWasReset: true });
          record("totp_disabled");
        }
        if (passwordHash !== undefined) {
          repository.updateUser(tx, id, {
            passwordHash,
            // 一度も使っていない人には、再設定の知らせは要らない。
            passwordWasReset: current.activatedAt !== null,
            mustChangePassword: true,
            failedLogins: 0,
          });
          record("password_reset");
        }
        if (input.disabled || takesOver) repository.deleteUserSessions(tx, id);
        return true;
      },
      { behavior: "immediate" },
    );

  const applied = recoveryCode === undefined ? apply() : await limitAttempts(`recovery:${id}`, 5, async () => apply());
  if (!applied) throw new AppError("recovery_code_required");
}
