import { randomBytes } from "node:crypto";
import { verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { decodeAttestationObject, isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import type { z } from "zod";
import {
  MAX_PASSKEYS,
  PASSKEY_TRANSPORTS,
  type newPasskeySchema,
  type PasskeyCreation,
  type passkeyListSchema,
  type PasskeyRequest,
  type PasskeySignature,
} from "../../contract/passkey.ts";
import { limitAttempts } from "../attempt-limiter.ts";
import { getDatabase, type Executor } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { CHALLENGE_MS, createChallenge, isValidChallenge, spendChallenge } from "../passkey-challenge.ts";
import * as repository from "../repositories/passkeys.ts";
import { findUser, updateSession, updateUser } from "../repositories/users.ts";
import { addressGroup, type RequestOrigin } from "../request-origin.ts";
import { audit, startSession, type Login } from "./sessions.ts";

/** 使う署名の方式（COSE の番号）。順に ES256、EdDSA、RS256。どの端末も、どれか 1 つは使える。 */
const ALGORITHMS = [-7, -8, -257];

/** 利用者が開いているサイト。パスキーは、これに結び付く（S-09）。 */
export interface Site {
  /** `https://medoteh.example:3443` のような、開いているサイト。ブラウザが署名の中に書く値と比べる。 */
  readonly origin: string;
  /** ドメイン名。IP アドレスで開いていれば `undefined` で、パスキーは使えない。 */
  readonly domain: string | undefined;
}

/** 署名させる値の使い道。ほかの使い道や、ほかの人のために作った値を使わせない。 */
const LOGIN = "login";
const registrationPurpose = (userId: number) => `register:${userId}`;
const verificationPurpose = (userId: number) => `verify:${userId}`;

/** 1 つの接続元から、1 分の間に失敗してよい回数。推測はできないので、計算を重くされないためだけにある。 */
const MAX_FAILURES_PER_ADDRESS = 20;

/**
 * パスキーを使えるドメイン名を返す。
 * @throws {AppError} IP アドレスで開いていれば `passkey_unavailable`
 */
function domainOf({ domain }: Site): string {
  if (domain === undefined) throw new AppError("passkey_unavailable");
  return domain;
}

/** 登録したパスキーを、ブラウザに伝える形にする。 */
const toDescriptor = ({ credentialId, transports }: repository.PasskeyRow) => ({
  type: "public-key" as const,
  id: credentialId,
  transports,
});

/** 自分のパスキーを返す。 */
export function listOwnPasskeys({ user }: Login, { domain }: Site): z.infer<typeof passkeyListSchema> {
  return {
    domain: domain ?? null,
    passkeys: repository.listPasskeys(getDatabase(), user.id).map((passkey) => ({
      id: passkey.id,
      name: passkey.name,
      domain: passkey.domain,
      createdAt: passkey.createdAt.toISOString(),
      lastUsedAt: passkey.lastUsedAt?.toISOString() ?? null,
    })),
  };
}

/**
 * パスキーの登録を始める。
 * @returns ブラウザに渡す条件
 * @throws {AppError} `passkey_unavailable`、`passkey_limit`
 */
export function startPasskey({ user }: Login, site: Site): PasskeyCreation {
  const domain = domainOf(site);
  return getDatabase().transaction(
    (tx) => {
      const registered = repository.listPasskeys(tx, user.id);
      if (registered.length >= MAX_PASSKEYS) throw new AppError("passkey_limit");
      let handle = findUser(tx, user.id)!.passkeyHandle;
      if (!handle) {
        handle = randomBytes(32).toString("base64url");
        updateUser(tx, user.id, { passkeyHandle: handle });
      }
      return {
        challenge: createChallenge(registrationPurpose(user.id)),
        rp: { name: "medoteh", id: domain },
        user: { id: handle, name: user.loginName, displayName: user.loginName },
        pubKeyCredParams: ALGORITHMS.map((alg) => ({ type: "public-key", alg })),
        timeout: CHALLENGE_MS,
        // 端末のメーカーは調べない。知る必要がなく、尋ねると、本人に余計な確認が出る。
        attestation: "none",
        // 同じ端末に 2 つ作らせない。ほかのドメイン名のものは、この端末にあっても使えないので含めない。
        excludeCredentials: registered.filter((passkey) => passkey.domain === domain).map(toDescriptor),
        authenticatorSelection: {
          // ログイン名を入れずに選べるように、端末に覚えさせる。
          residentKey: "required",
          requireResidentKey: true,
          // パスキーだけでログインさせるので、持っていることに加えて、指紋や PIN を必ず求める。
          userVerification: "required",
        },
      };
    },
    { behavior: "immediate" },
  );
}

/**
 * 端末のメーカーの証明を取り除く。頼んでいなくても付けて送れ、確かめようとすると、
 * ライブラリーがその証明書に書かれた URL を開きに行く。利用者が選んだ宛先へサーバーから通信させない。
 */
function withoutAttestation(attestationObject: string): string {
  const authData = decodeAttestationObject(isoBase64URL.toBuffer(attestationObject)).get("authData");
  const fields = new Map<string, string | Uint8Array | Map<string, never>>([
    ["fmt", "none"],
    ["attStmt", new Map<string, never>()],
    ["authData", authData],
  ]);
  return isoBase64URL.fromBuffer(isoCBOR.encode(fields));
}

/**
 * ブラウザが作ったパスキーを確かめる。
 * @returns パスキーと、署名された値。正しくなければ `undefined`
 */
async function verifyNewPasskey(input: z.infer<typeof newPasskeySchema>, site: Site, purpose: string) {
  let spent = "";
  try {
    const { clientDataJSON, attestationObject } = input.response;
    const { verified, registrationInfo } = await verifyRegistrationResponse({
      response: {
        ...input,
        response: { clientDataJSON, attestationObject: withoutAttestation(attestationObject) },
        clientExtensionResults: {},
      },
      expectedChallenge: (challenge) => {
        spent = challenge;
        return isValidChallenge(challenge, purpose);
      },
      expectedOrigin: site.origin,
      expectedRPID: domainOf(site),
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS,
    });
    // 外側の ID は署名されていない。中の ID と違えば、使えないパスキーになる。
    if (!verified || registrationInfo.credential.id !== input.id) return undefined;
    return { credential: registrationInfo.credential, challenge: spent };
  } catch (error) {
    if (error instanceof AppError) throw error;
    // 形の崩れた入力でも、ライブラリーは例外を投げる。理由は、攻撃の手がかりになるので返さない。
    return undefined;
  }
}

/**
 * ブラウザが作ったパスキーを登録する。名前は、登録した端末の種類にする。
 * @throws {AppError} `passkey_unavailable`、`passkey_limit`、`passkey_rejected`
 */
export async function addPasskey(
  { user }: Login,
  input: z.infer<typeof newPasskeySchema>,
  site: Site,
  origin: RequestOrigin,
): Promise<void> {
  const domain = domainOf(site);
  const verified = await verifyNewPasskey(input, site, registrationPurpose(user.id));
  if (!verified) throw new AppError("passkey_rejected");
  const { credential, challenge } = verified;
  getDatabase().transaction(
    (tx) => {
      // 同時に送られても、上限を超えさせない。
      if (repository.listPasskeys(tx, user.id).length >= MAX_PASSKEYS) throw new AppError("passkey_limit");
      const added =
        spendChallenge(challenge) &&
        repository.insertPasskey(tx, {
          userId: user.id,
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString("base64url"),
          domain,
          signCount: credential.counter,
          transports: PASSKEY_TRANSPORTS.filter((known) => input.response.transports?.includes(known)),
          name: origin.device,
          createdAt: new Date(),
        });
      if (!added) throw new AppError("passkey_rejected");
      audit(tx, "passkey_added", user.id, user.id, origin);
    },
    { behavior: "immediate" },
  );
}

/**
 * 自分のパスキーの名前を変える。
 * @throws {AppError} 自分のものでなければ `not_found`
 */
export function renameOwnPasskey({ user }: Login, id: number, name: string): void {
  if (!repository.renamePasskey(getDatabase(), user.id, id, name)) throw new AppError("not_found");
}

/**
 * 自分のパスキーを消す。
 * @throws {AppError} 自分のものでなければ `not_found`
 */
export function removePasskey({ user }: Login, id: number, origin: RequestOrigin): void {
  getDatabase().transaction((tx) => {
    if (!repository.deletePasskey(tx, user.id, id)) throw new AppError("not_found");
    audit(tx, "passkey_removed", user.id, user.id, origin);
  });
}

/** ブラウザに渡す、署名の条件を作る。 */
const requestSignature = (site: Site, purpose: string, allowed: readonly repository.PasskeyRow[]): PasskeyRequest => ({
  challenge: createChallenge(purpose),
  rpId: domainOf(site),
  timeout: CHALLENGE_MS,
  allowCredentials: allowed.map(toDescriptor),
  userVerification: "required",
});

/**
 * パスキーでのログインを始める。誰がログインするかは、まだ分からない。
 * @throws {AppError} `passkey_unavailable`
 */
export const startPasskeyLogin = (site: Site): PasskeyRequest => requestSignature(site, LOGIN, []);

/**
 * パスキーでの本人確認を始める。
 * @throws {AppError} `passkey_unavailable`
 */
export function startPasskeyVerification({ user }: Login, site: Site): PasskeyRequest {
  const registered = repository.listPasskeys(getDatabase(), user.id);
  const usable = registered.filter(({ domain }) => domain === site.domain);
  return requestSignature(site, verificationPurpose(user.id), usable);
}

/**
 * パスキーの署名を確かめる。
 * @returns 使ったパスキーと、使い終えたことを記録する関数。正しくなければ `undefined`
 */
async function verifySignature(input: PasskeySignature, site: Site, purpose: string) {
  const passkey = repository.findPasskey(getDatabase(), input.id);
  if (!passkey || passkey.domain !== site.domain) return undefined;
  let spent = "";
  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response: { ...input, clientExtensionResults: {} },
      expectedChallenge: (challenge) => {
        spent = challenge;
        return isValidChallenge(challenge, purpose);
      },
      expectedOrigin: site.origin,
      expectedRPID: passkey.domain,
      credential: {
        id: passkey.credentialId,
        publicKey: isoBase64URL.toBuffer(passkey.publicKey),
        counter: passkey.signCount,
      },
      requireUserVerification: true,
    });
    if (!verified) return undefined;
    /** 記録する。同じ署名を同時に送られたときは、1 つだけで `true` を返す。 */
    const spend = (tx: Executor) =>
      spendChallenge(spent) && repository.markPasskeyUsed(tx, passkey.id, authenticationInfo.newCounter, new Date());
    return { passkey, spend };
  } catch {
    // 形の崩れた入力でも、ライブラリーは例外を投げる。
    return undefined;
  }
}

/**
 * パスキーだけでログインする。端末が本人を確かめているので、2 要素認証のコードは求めない。
 *
 * パスワードの失敗で停止したアカウントでも使え、停止は解かない（ADR-0017）。
 * パスキーがないこと、アカウントを使えないことは、どれも同じ失敗とし、区別して伝えない。
 * @returns Cookie に入れるトークン
 * @throws {AppError} `passkey_unavailable`、`passkey_rejected`、`too_many_attempts`
 */
export async function logInWithPasskey(input: PasskeySignature, site: Site, origin: RequestOrigin): Promise<string> {
  domainOf(site);
  let token: string | undefined;
  await limitAttempts(`passkey:${addressGroup(origin.address)}`, MAX_FAILURES_PER_ADDRESS, async () => {
    const verified = await verifySignature(input, site, LOGIN);
    if (!verified) return false;
    return getDatabase().transaction(
      (tx) => {
        const user = findUser(tx, verified.passkey.userId);
        if (!user || user.disabledAt || user.deletedAt) return false;
        // 端末が選んだ利用者と、鍵の持ち主が同じことを確かめる。
        if (input.response.userHandle !== user.passkeyHandle || !verified.spend(tx)) return false;
        audit(tx, "login", user.id, user.id, origin);
        token = startSession(tx, user.id, origin);
        return true;
      },
      { behavior: "immediate" },
    );
  });
  if (token === undefined) throw new AppError("passkey_rejected");
  return token;
}

/**
 * パスキーで本人確認をやり直し、その時点を記録する。
 * @throws {AppError} `passkey_unavailable`、`passkey_rejected`、`too_many_attempts`
 */
export async function verifyAgainWithPasskey(
  { user, session }: Login,
  input: PasskeySignature,
  site: Site,
): Promise<void> {
  domainOf(site);
  const matches = await limitAttempts(`own-passkey:${user.id}`, 5, async () => {
    const verified = await verifySignature(input, site, verificationPurpose(user.id));
    return verified?.passkey.userId === user.id && verified.spend(getDatabase());
  });
  if (!matches) throw new AppError("passkey_rejected");
  updateSession(getDatabase(), session.id, { verifiedAt: new Date() });
}
