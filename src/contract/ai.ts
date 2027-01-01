import { z } from "zod";
import { codesSchema } from "./code.ts";
import { instantSchema } from "./common.ts";
import { dosageSchema } from "./dosage.ts";

/** 対応する AI のサービス（R-28a）。 */
export const AI_SERVICES = ["openai", "ollama"] as const;

/** {@link AI_SERVICES} の型。 */
export type AiService = (typeof AI_SERVICES)[number];

/**
 * AI のサービスと送受信する側。管理者が環境変数で決める（ADR-0011）。
 * `browser` では、API キーを本人のブラウザに渡す。
 */
export const AI_ACCESSES = ["server", "browser"] as const;

/**
 * AI のサービスを使えなかった理由。相手の応答の文は見せず、この中のどれかで伝える（S-25）。
 * - `address_not_allowed`: サーバー自身など、つないではいけない相手だった
 * - `blocked`: ブラウザからつなげなかった。相手の許可（CORS）がないことが多いが、理由は区別できない
 * - `not_found`: モデルか、API のパスがない
 * - `bad_response`: 決めた形の応答ではなかった
 * - `wrong_answer`: 形は正しいが、その薬の用法として使えなかった
 */
export const AI_FAILURES = [
  "address_not_allowed",
  "unreachable",
  "blocked",
  "certificate",
  "timeout",
  "unauthorized",
  "not_found",
  "busy",
  "bad_response",
  "wrong_answer",
] as const;

/** {@link AI_FAILURES} の型。 */
export type AiFailure = (typeof AI_FAILURES)[number];

/** 利用者ごとに、AI へ同時に送ってよい数。Ollama は家の機械で動くことが多いので、重い処理を重ねない。 */
export const AI_CONCURRENCY: Readonly<Record<AiService, number>> = { openai: 4, ollama: 1 };

/** 待つ時間の上限として選べる範囲（秒）。 */
export const AI_TIMEOUT_SECONDS = { min: 1, max: 300, initial: 60 } as const;

/**
 * 接続先の URL として使えるか。
 * 名前とパスワードは画面に見えたまま残り、クエリとフラグメントは決まったパスを付けると意味が変わるので断る。
 */
function isBaseUrl(text: string): boolean {
  if (!/^https?:\/\/[^?#@\\]+$/i.test(text) || !URL.canParse(text)) return false;
  const { username, password } = new URL(text);
  return username === "" && password === "";
}

/** HTTP のヘッダーに入れる値。改行などを入れて、ほかのヘッダーを足せないようにする。 */
const headerValue = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[\x21-\x7e]+$/);

/** 接続先のうち、秘密でない項目。 */
const connectionSchema = z.object({
  service: z.enum(AI_SERVICES),
  /** API の決まったパスの前の部分。例: `https://api.openai.com/v1`、`http://192.168.1.20:11434` */
  baseUrl: z.string().trim().max(500).refine(isBaseUrl),
  model: z.string().trim().min(1).max(200),
  /** OpenAI の組織とプロジェクトの ID。指定しなければ null。 */
  organization: headerValue.nullable(),
  project: headerValue.nullable(),
  timeoutSeconds: z.int().min(AI_TIMEOUT_SECONDS.min).max(AI_TIMEOUT_SECONDS.max),
});

/** {@link connectionSchema} の型。 */
export type AiConnection = z.infer<typeof connectionSchema>;

/** API キーの入力。書かなければ登録済みのものを使い続け、null なら消す。 */
const apiKeyInput = headerValue.nullable().optional();

/** `PUT /api/v1/account/ai/connection` の入力。 */
export const aiConnectionInputSchema = connectionSchema.extend({ apiKey: apiKeyInput });

/** {@link aiConnectionInputSchema} の型。 */
export type AiConnectionInput = z.infer<typeof aiConnectionInputSchema>;

/** `PUT /api/v1/account/ai` の入力。用法の AI 自動判別の ON と OFF（R-28）。 */
export const aiSwitchSchema = z.object({ enabled: z.boolean() });

/** 用法の AI 自動判別の設定。API キーは返さず、登録済みかだけを伝える（S-28）。 */
export const aiSettingsSchema = z.object({
  enabled: z.boolean(),
  access: z.enum(AI_ACCESSES),
  /** まだ設定していなければ null。 */
  connection: connectionSchema.extend({ hasApiKey: z.boolean() }).nullable(),
  /** 今の設定での、最後の接続チェック。まだ終わっていなければ null。`failure` が null なら合格（R-28b）。 */
  check: z.object({ at: instantSchema, failure: z.enum(AI_FAILURES).nullable() }).nullable(),
});

/** {@link aiSettingsSchema} の型。 */
export type AiSettings = z.infer<typeof aiSettingsSchema>;

/** AI のサービスに送る要求。サーバーがすべてを組み立て、ブラウザは中身を変えずに送る（ADR-0011）。 */
export const aiRequestSchema = z.object({
  url: z.string(),
  method: z.enum(["GET", "POST"]),
  headers: z.record(z.string(), z.string()),
  body: z.string().nullable(),
  timeoutSeconds: z.int(),
});

/** {@link aiRequestSchema} の型。 */
export type AiRequest = z.infer<typeof aiRequestSchema>;

/** ブラウザが受け取った応答。ブラウザを信用せず、中身はサーバーが調べる。 */
const aiReplySchema = z.union([
  z.object({ status: z.int(), body: z.string() }),
  z.object({ failure: z.enum(["blocked", "timeout"]) }),
]);

/** {@link aiReplySchema} の型。 */
export type AiReply = z.infer<typeof aiReplySchema>;

/** ブラウザが送受信する設定のときに、2 回目の呼び出しで付ける応答。`version` は、1 回目の {@link relaySchema} のものを返す。 */
const relayedSchema = z.object({ version: z.string().max(100), reply: aiReplySchema }).nullable();

/** {@link relayedSchema} の型。 */
export type AiRelayed = z.infer<typeof relayedSchema>;

/** ブラウザに送ってもらう要求と、設定の版。これがあれば、ブラウザが送り、応答を付けて呼び直す。 */
const relaySchema = z.object({ version: z.string(), request: aiRequestSchema }).nullable();

/** `POST /api/v1/account/ai/check` の入力。 */
export const aiCheckInputSchema = z.object({ relayed: relayedSchema });

/** {@link aiCheckInputSchema} の型。 */
export type AiCheckInput = z.infer<typeof aiCheckInputSchema>;

/** `POST /api/v1/account/ai/check` の応答。 */
export const aiCheckSchema = z.object({ settings: aiSettingsSchema, relay: relaySchema });

/** {@link aiCheckSchema} の型。 */
export type AiCheck = z.infer<typeof aiCheckSchema>;

/** `POST /api/v1/account/ai/models` の入力。保存する前の内容で、使えるモデルを調べる。 */
export const aiModelsInputSchema = aiConnectionInputSchema
  .omit({ model: true })
  .extend({ reply: aiReplySchema.nullable() });

/** {@link aiModelsInputSchema} の型。 */
export type AiModelsInput = z.infer<typeof aiModelsInputSchema>;

/** `POST /api/v1/account/ai/models` の応答。調べられなければ、一覧を空にして理由を入れる。`request` の扱いは接続チェックと同じ。 */
export const aiModelsSchema = z.object({
  models: z.array(z.string()),
  failure: z.enum(AI_FAILURES).nullable(),
  request: aiRequestSchema.nullable(),
});

/** {@link aiModelsSchema} の型。 */
export type AiModels = z.infer<typeof aiModelsSchema>;

/** `POST /api/v1/ai-suggestions` の入力。薬の情報は受け取らず、サーバーが QR を読み直す（R-28）。 */
export const aiSuggestionInputSchema = z.object({
  /** 読み取りに使ったものと同じ中身。 */
  codes: codesSchema,
  /** 読み取りの応答の `records` の、何番目か。0 から数える。 */
  record: z.int().min(0),
  /** その記録の `medications` の、何番目か。0 から数える。 */
  medication: z.int().min(0),
  relayed: relayedSchema,
});

/** {@link aiSuggestionInputSchema} の型。 */
export type AiSuggestionInput = z.infer<typeof aiSuggestionInputSchema>;

/**
 * `POST /api/v1/ai-suggestions` の応答。利用者が選ぶまで、候補を使わない。
 * `dosage` と `failure` がどちらも null なら、AI が読めなかったか、AI に渡せない薬だった。
 */
export const aiSuggestionSchema = z.object({
  dosage: dosageSchema.nullable(),
  failure: z.enum(AI_FAILURES).nullable(),
  relay: relaySchema,
});

/** {@link aiSuggestionSchema} の型。 */
export type AiSuggestion = z.infer<typeof aiSuggestionSchema>;
