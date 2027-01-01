import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(argon2);

/** OWASP が推奨する Argon2id の最小の設定（19 MiB、2 回、並列 1）。 */
const PARAMETERS = { memory: 19_456, passes: 2, parallelism: 1 } as const;
const KEY_LENGTH = 32;

/** PHC 形式の文字列から、計算に使った値を取り出す。 */
const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w+/]+)\$([\w+/]+)$/;

/** PHC 形式に合わせ、`=` のない Base64 にする。 */
const encode = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

/**
 * パスワードをハッシュ化する。
 * 後から強さを変えても古いハッシュを確かめられるように、計算に使った値も一緒に残す。
 * @param password 平文のパスワード
 * @returns PHC 形式の文字列
 */
export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16);
  const key = await derive("argon2id", { ...PARAMETERS, message: password, nonce, tagLength: KEY_LENGTH });
  const { memory, passes, parallelism } = PARAMETERS;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${encode(nonce)}$${encode(key)}`;
}

/**
 * パスワードがハッシュと合うかを調べる。
 * @throws {Error} ハッシュの形式が壊れているとき
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const match = PHC.exec(hash);
  if (!match) throw new Error("パスワードのハッシュの形式が正しくない");
  const expected = Buffer.from(match[5]!, "base64");
  const actual = await derive("argon2id", {
    message: password,
    nonce: Buffer.from(match[4]!, "base64"),
    memory: Number(match[1]),
    passes: Number(match[2]),
    parallelism: Number(match[3]),
    tagLength: expected.length,
  });
  return timingSafeEqual(actual, expected);
}
