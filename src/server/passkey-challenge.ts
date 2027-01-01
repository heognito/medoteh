import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** 作ってから使えなくなるまでの時間。端末の画面で指紋などを確かめる間は、待てるようにする。 */
export const CHALLENGE_MS = 5 * 60 * 1000;

const RANDOM_BYTES = 16;
const EXPIRY_BYTES = 6;
const BODY_BYTES = RANDOM_BYTES + EXPIRY_BYTES;

/**
 * 署名の鍵と、使い終えた値の置き場所。
 * Next.js がビルドした API どうしで、モジュールが分かれても同じものを使えるように、globalThis に置く。
 * 起動のたびに変わるので、再起動すると、前に作った値はすべて使えなくなる。
 */
const holder = globalThis as typeof globalThis & {
  medotehChallenges?: { readonly key: Buffer; readonly used: Map<string, number> };
};
const challenges = (holder.medotehChallenges ??= { key: randomBytes(32), used: new Map() });

const sign = (body: Buffer, purpose: string) =>
  createHmac("sha256", challenges.key).update(body).update(purpose).digest();

/**
 * パスキーに署名させる、1 回だけ使える値を作る。
 *
 * 作った値は覚えず、サーバーの署名で見分ける。ログインしていない人が大量に求めても、メモリーは増えず、
 * ほかの人の値を忘れることもない。
 * @param purpose 使い道。ほかの使い道では使えないようにする
 * @returns Base64url の文字列
 */
export function createChallenge(purpose: string): string {
  const body = Buffer.concat([randomBytes(RANDOM_BYTES), Buffer.alloc(EXPIRY_BYTES)]);
  body.writeUIntBE(Date.now() + CHALLENGE_MS, RANDOM_BYTES, EXPIRY_BYTES);
  return Buffer.concat([body, sign(body, purpose)]).toString("base64url");
}

/** {@link createChallenge} で同じ使い道のために作り、まだ使える値かを調べる。 */
export function isValidChallenge(challenge: string, purpose: string): boolean {
  const bytes = Buffer.from(challenge, "base64url");
  const body = bytes.subarray(0, BODY_BYTES);
  const expected = sign(body, purpose);
  const actual = bytes.subarray(BODY_BYTES);
  if (body.length !== BODY_BYTES || actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return false;
  return body.readUIntBE(RANDOM_BYTES, EXPIRY_BYTES) > Date.now() && !challenges.used.has(body.toString("hex"));
}

/**
 * 値を使い終えたことにする。署名を確かめた後に呼ぶ。正しく使われた値だけを覚えるので、数は増えすぎない。
 * @returns 初めて使われたか。同時に送られた同じ応答の 2 つ目では `false` になる
 */
export function spendChallenge(challenge: string): boolean {
  const now = Date.now();
  for (const [id, expiresAt] of challenges.used) if (expiresAt <= now) challenges.used.delete(id);
  const body = Buffer.from(challenge, "base64url").subarray(0, BODY_BYTES);
  const id = body.toString("hex");
  if (challenges.used.has(id)) return false;
  challenges.used.set(id, body.readUIntBE(RANDOM_BYTES, EXPIRY_BYTES));
  return true;
}
