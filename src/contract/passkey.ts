import { z } from "zod";
import { idSchema, instantSchema } from "./common.ts";

/** 1 人が登録できるパスキーの数。 */
export const MAX_PASSKEYS = 10;

/** パスキーをつなぐ方法。登録したときの値を、次に使うときにブラウザへ伝えると、選ぶ画面が分かりやすくなる。 */
export const PASSKEY_TRANSPORTS = ["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"] as const;

/** Base64url にしたバイト列。WebAuthn の値は、すべてこの形で送り合う。 */
const bytes = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .regex(/^[A-Za-z0-9_-]+$/);

/** パスキーの ID。規格の上限は 1023 バイトである。 */
const credentialId = bytes(1364);

/** すでにあるパスキーを、ブラウザに伝える形。 */
const descriptorSchema = z.object({
  type: z.literal("public-key"),
  id: z.string(),
  transports: z.array(z.enum(PASSKEY_TRANSPORTS)),
});

/** `POST /api/v1/account/passkeys/options` の応答。ブラウザがパスキーを作るときの条件。 */
export const passkeyCreationSchema = z.object({
  /** 1 回だけ使える値。これに署名させて、前に作った応答の使い回しを防ぐ。 */
  challenge: z.string(),
  rp: z.object({ name: z.string(), id: z.string() }),
  user: z.object({ id: z.string(), name: z.string(), displayName: z.string() }),
  pubKeyCredParams: z.array(z.object({ type: z.literal("public-key"), alg: z.number().int() })),
  timeout: z.number().int(),
  attestation: z.literal("none"),
  excludeCredentials: z.array(descriptorSchema),
  authenticatorSelection: z.object({
    residentKey: z.literal("required"),
    requireResidentKey: z.literal(true),
    userVerification: z.literal("required"),
  }),
});

/** {@link passkeyCreationSchema} の型。 */
export type PasskeyCreation = z.infer<typeof passkeyCreationSchema>;

/** `POST /api/v1/account/passkeys` の入力。ブラウザが作ったパスキー。 */
export const newPasskeySchema = z.object({
  id: credentialId,
  rawId: credentialId,
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: bytes(8192),
    // 端末のメーカーの証明書が付くことがある。使わないが、大きさだけは許す。
    attestationObject: bytes(65_536),
    // 新しい方法が増えても登録できるように、知らない値も受け取り、サーバーで取り除く。
    transports: z.array(z.string().max(30)).max(20).optional(),
  }),
});

/** `POST /api/v1/session/passkey/options` と `POST /api/v1/session/verification/options` の応答。ブラウザがパスキーで署名するときの条件。 */
export const passkeyRequestSchema = z.object({
  /** 1 回だけ使える値。これに署名させる。 */
  challenge: z.string(),
  rpId: z.string(),
  timeout: z.number().int(),
  /** 使ってよいパスキー。ログインでは、誰のものかがまだ分からないので空にし、端末で選んでもらう。 */
  allowCredentials: z.array(descriptorSchema),
  userVerification: z.literal("required"),
});

/** {@link passkeyRequestSchema} の型。 */
export type PasskeyRequest = z.infer<typeof passkeyRequestSchema>;

/** パスキーで署名した結果。`POST /api/v1/session/passkey` の入力。 */
export const passkeySignatureSchema = z.object({
  id: credentialId,
  rawId: credentialId,
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: bytes(8192),
    authenticatorData: bytes(8192),
    signature: bytes(2048),
    /** 登録したときに渡した、利用者を表す値。使うパスキーを指定したときは、付かない端末もある。 */
    userHandle: bytes(128).optional(),
  }),
});

/** {@link passkeySignatureSchema} の型。 */
export type PasskeySignature = z.infer<typeof passkeySignatureSchema>;

/** `PUT /api/v1/account/passkeys/{id}` の入力。 */
export const passkeyNameSchema = z.object({ name: z.string().trim().min(1).max(50) });

/** `GET /api/v1/account/passkeys` の応答。登録した順に並ぶ。 */
export const passkeyListSchema = z.object({
  /** 今開いているアドレスのドメイン名。IP アドレスで開いていて、パスキーを使えなければ null。 */
  domain: z.string().nullable(),
  passkeys: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      /** 登録したときのドメイン名。ほかのアドレスでは使えない。 */
      domain: z.string(),
      createdAt: instantSchema,
      /** 最後にログインか本人確認に使った時点。まだなら null。 */
      lastUsedAt: instantSchema.nullable(),
    }),
  ),
});
