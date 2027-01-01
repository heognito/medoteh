import { createHash, createHmac, randomBytes } from "node:crypto";

/** RFC 4648 の Base32 の文字。認証アプリが読める形にそろえる。 */
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** コードが変わる間隔。認証アプリの初期値と同じにする。 */
const STEP_SECONDS = 30;

/** バイト列を Base32 にする。 */
export function toBase32(bytes: Buffer): string {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((group) => BASE32[Number.parseInt(group.padEnd(5, "0"), 2)]).join("");
}

/** Base32 をバイト列に戻す。 */
function fromBase32(text: string): Buffer {
  const bits = [...text].map((character) => BASE32.indexOf(character).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((group) => Number.parseInt(group, 2)));
}

/** 新しい TOTP の鍵を作る。長さは RFC 4226 が勧める 160 ビットにする。 */
export function createTotpSecret(): string {
  return toBase32(randomBytes(20));
}

/** ある時間枠の 6 桁のコードを計算する（RFC 6238、SHA-1）。 */
function totpAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = digest.at(-1)! & 0x0f;
  return String((digest.readUInt32BE(offset) & 0x7fff_ffff) % 1_000_000).padStart(6, "0");
}

/**
 * TOTP のコードを確かめる。端末の時計のずれを考え、前後 1 つの時間枠まで受け付ける。
 * @param lastStep 最後に使われた時間枠。それ以前のコードは、のぞき見て使い回されたものとして断る
 * @returns 使われた時間枠。正しくなければ `undefined`
 */
export function matchTotp(secret: string, code: string, lastStep: number, now = Date.now()): number | undefined {
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  return [current - 1, current, current + 1].find((step) => step > lastStep && totpAt(secret, step) === code);
}

/** 入力されたコードから、区切りと空白を除き、大文字にそろえる。 */
export function normalizeCode(input: string): string {
  return input.normalize("NFKC").replace(/[\s-]/g, "").toUpperCase();
}

/**
 * 1 回だけ使えるコードを作る。
 * @param groups 4 文字ずつの組の数。1 組で 20 ビットになる
 * @returns 例: `ABCD-EFGH-JKLM`
 */
export function createOneTimeCode(groups: number): string {
  return toBase32(randomBytes(groups * 3))
    .slice(0, groups * 4)
    .match(/.{4}/g)!
    .join("-");
}

/** 保存と照合に使うハッシュ。十分に長い乱数なので、パスワードのような遅い関数は要らない。 */
export function hashCode(code: string): string {
  return createHash("sha256").update(normalizeCode(code)).digest("hex");
}
