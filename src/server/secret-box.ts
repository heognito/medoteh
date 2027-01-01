import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadConfig, type ServerConfig } from "./config.ts";

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** 鍵を、ファイルに書く形にする。 */
export const formatKey = (key: Buffer): string => `${key.toString("base64")}\n`;

/**
 * 暗号化の鍵のファイルを読む。
 * @returns 32 バイトの鍵
 * @throws {Error} 長さが違うとき。別のファイルを指定した誤りに気づけるよう、理由を出す
 */
export function readKey(file: string): Buffer {
  const key = Buffer.from(readFileSync(file, "utf8").trim(), "base64");
  if (key.length !== KEY_BYTES) throw new Error(`${file} は、Base64 にした 32 バイトの鍵ではない`);
  return key;
}

/**
 * 起動時に鍵を確かめる。指定がなければ、最初の起動で `/data` に作る。
 * @throws {Error} 指定された鍵を読めないとき。勝手に作ると、保存済みの秘密情報を読めなくなる
 */
export function prepareSecretKey(config: ServerConfig): void {
  if (!config.secretKeyProvided && !existsSync(config.secretKeyFile)) {
    writeFileSync(config.secretKeyFile, formatKey(randomBytes(KEY_BYTES)), { mode: 0o600, flag: "wx" });
  }
  readKey(config.secretKeyFile);
}

/**
 * 秘密情報を AES-256-GCM で暗号化する。
 * @param text 平文
 * @param context 使う場所を表す文字列。別の行に写された暗号文を、復号できないようにする
 * @returns Base64 の文字列
 */
export function seal(text: string, context: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", readKey(loadConfig().secretKeyFile), iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/**
 * {@link seal} で暗号化したものを戻す。
 * @throws {Error} 鍵か `context` が違うか、書き換えられているとき
 */
export function unseal(sealed: string, context: string): string {
  const bytes = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", readKey(loadConfig().secretKeyFile), bytes.subarray(0, IV_BYTES))
    .setAAD(Buffer.from(context))
    .setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}
