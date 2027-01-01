import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { CurrentUser } from "../../contract/account.ts";
import { passkeyCreationSchema, passkeyRequestSchema } from "../../contract/passkey.ts";
import { ApiError, callApi } from "../api.ts";

/**
 * パスキーを使えない理由。使えるなら `undefined`。画面の文言を選ぶために使う。
 * 証明書の警告を承認して開いていることは、画面からは分からない。使ってみて失敗したときに伝える。
 */
export function passkeyObstacle(): "passkeyInsecure" | "passkeyAddress" | "passkeyBrowser" | undefined {
  if (!window.isSecureContext) return "passkeyInsecure";
  // IPv4 は数字だけの区切りで終わり、IPv6 は `[]` で囲まれている。どちらもドメイン名にはない形である。
  if (/^\[|\.\d+$/.test(window.location.hostname)) return "passkeyAddress";
  return browserSupportsWebAuthn() ? undefined : "passkeyBrowser";
}

/** 今のアドレスで、この人が本人確認にパスキーを使えるか。 */
export const canVerifyWithPasskey = ({ passkeyDomains }: CurrentUser): boolean =>
  passkeyObstacle() === undefined && passkeyDomains.includes(window.location.hostname);

/**
 * 端末でパスキーを使う。失敗の理由は、画面で見せるコードに直す。
 * @throws {ApiError} もう登録してある端末なら `passkey_exists`、ほかは `passkey_failed`
 */
async function onDevice<Result>(ceremony: Promise<Result>): Promise<Result> {
  try {
    return await ceremony;
  } catch (error) {
    // 途中でやめたことと時間切れは、同じ失敗として届く。ブラウザは、ほかのサイトに知られないよう区別しない。
    const { name } = (error instanceof Error && error.cause instanceof Error ? error.cause : error) as Error;
    throw new ApiError(name === "InvalidStateError" ? "passkey_exists" : "passkey_failed");
  }
}

/** この端末にパスキーを作り、登録する。 */
export async function registerPasskey(): Promise<void> {
  const optionsJSON = passkeyCreationSchema.parse(await callApi("POST", "/account/passkeys/options"));
  await callApi("POST", "/account/passkeys", await onDevice(startRegistration({ optionsJSON })));
}

/**
 * 端末のパスキーで署名する。
 * @param path 署名の条件を返す API
 */
async function sign(path: string) {
  const optionsJSON = passkeyRequestSchema.parse(await callApi("POST", path));
  return onDevice(startAuthentication({ optionsJSON }));
}

/** パスキーでログインする。 */
export async function logInWithPasskey(): Promise<void> {
  await callApi("POST", "/session/passkey", await sign("/session/passkey/options"));
}

/** パスキーで本人確認をやり直す。 */
export async function verifyWithPasskey(): Promise<void> {
  await callApi("PUT", "/session/verification", { passkey: await sign("/session/verification/options") });
}
