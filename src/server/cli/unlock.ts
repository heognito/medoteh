/**
 * ログインの失敗で停止したアカウントを、サーバーの上で解除する。
 * 唯一の管理者が停止したときに使う: `docker exec <コンテナ> node src/server/cli/unlock.ts <ログイン名>`
 */
import { loadConfig } from "../config.ts";
import { openDatabase } from "../db/client.ts";
import { findUserByLoginName, insertAudit, updateUser } from "../repositories/users.ts";

const loginName = process.argv[2];
if (!loginName) {
  console.error("使い方: node src/server/cli/unlock.ts <ログイン名>");
  process.exit(2);
}

const database = openDatabase(loadConfig().databaseFile);
const user = findUserByLoginName(database, loginName);
if (user) {
  updateUser(database, user.id, { failedLogins: 0 });
  insertAudit(database, {
    at: new Date(),
    action: "account_unlocked",
    actorId: null,
    subjectId: user.id,
    address: "",
    device: "docker exec",
  });
}
database.$client.close();
console.log(user ? "解除した" : "アカウントが見つからない");
process.exitCode = user ? 0 : 1;
