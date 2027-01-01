import { z } from "zod";
import type { AiConnection, AiReply, AiRequest } from "../../contract/ai.ts";
import { AiError } from "./error.ts";
import { ANSWER_JSON_SCHEMA, SYSTEM_PROMPT, type AiInput } from "./prompt.ts";

/** 用法の答えの、応答の大きさの上限（文字）。考えた過程を含めて返すモデルでも足りる。 */
const MAX_ANSWER_LENGTH = 64 * 1024;

/** 答えの長さの上限（トークン）。まれに同じ文字を出し続けるモデルがあり、時間切れまで家の機械を占める。 */
const MAX_ANSWER_TOKENS = 1000;

/** プロンプト、最も長い入力、答えが収まる長さ（トークン）。初期値が短い環境では、先頭の規則から捨てられる。 */
const CONTEXT_TOKENS = 8192;

/** モデルの一覧を待つ、最も長い時間（秒）。 */
const MAX_LIST_SECONDS = 15;

/** 一覧に出すモデルの数と、名前の長さの上限。 */
const MAX_MODELS = 500;
const MAX_MODEL_NAME = 200;

/** 要求を作る材料。 */
export type AiTarget = Omit<AiConnection, "model"> & { readonly apiKey: string | null };

/** 接続先の URL を 1 つの書き方にそろえる。形は `src/contract/ai.ts` で調べてある。 */
export const normalizeBaseUrl = (text: string): string => new URL(text).href.replace(/\/+$/, "");

/** 決まったパスへの要求を作る。`path` に利用者の入力を渡さない。 */
function requestTo(target: AiTarget, path: string, timeoutSeconds: number, body?: unknown): AiRequest {
  return {
    url: `${target.baseUrl}${path}`,
    method: body === undefined ? "GET" : "POST",
    headers: {
      accept: "application/json",
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(target.apiKey && { authorization: `Bearer ${target.apiKey}` }),
      ...(target.organization && { "openai-organization": target.organization }),
      ...(target.project && { "openai-project": target.project }),
    },
    body: body === undefined ? null : JSON.stringify(body),
    timeoutSeconds,
  };
}

/** 使えるモデルの一覧を求める要求を作る。 */
export const modelsRequest = (target: AiTarget): AiRequest =>
  requestTo(
    target,
    target.service === "openai" ? "/models" : "/api/tags",
    Math.min(target.timeoutSeconds, MAX_LIST_SECONDS),
  );

/** 薬 1 つの用法を尋ねる要求を作る。道具は渡さない（S-27）。 */
export function dosageRequest(target: AiTarget & { readonly model: string }, input: AiInput): AiRequest {
  const user = { role: "user", content: input.json };
  if (target.service === "openai") {
    return requestTo(target, "/responses", target.timeoutSeconds, {
      model: target.model,
      instructions: SYSTEM_PROMPT,
      input: [user],
      text: { format: { type: "json_schema", name: "dosage", strict: true, schema: ANSWER_JSON_SCHEMA } },
      store: false,
    });
  }
  // 形の指定だけでは項目の意味が伝わらないので、公式の文書の勧めに従い、文字でも付ける。
  const system = `${SYSTEM_PROMPT}\n# 出力の JSON Schema\n${JSON.stringify(ANSWER_JSON_SCHEMA)}`;
  return requestTo(target, "/api/chat", target.timeoutSeconds, {
    model: target.model,
    messages: [{ role: "system", content: system }, user],
    format: ANSWER_JSON_SCHEMA,
    stream: false,
    // 考えさせると、答える前に長さの上限に達することがある。
    think: false,
    options: { temperature: 0, num_ctx: CONTEXT_TOKENS, num_predict: MAX_ANSWER_TOKENS },
  });
}

/**
 * 応答の JSON を取り出し、`schema` で検証する。応答の文は、例外にもログにも入れない。
 * @throws {AiError} ステータスごとの理由。形が違えば `bad_response`
 */
function parseReply<Schema extends z.ZodType>(reply: AiReply, schema: Schema): z.infer<Schema> {
  if ("failure" in reply) throw new AiError(reply.failure);
  const { status, body } = reply;
  if (status === 401 || status === 403) throw new AiError("unauthorized");
  if (status === 404) throw new AiError("not_found");
  if (status === 429 || status === 503) throw new AiError("busy");
  // 転送（3xx）もここで断る。
  if (status !== 200) throw new AiError("bad_response");
  try {
    return schema.parse(JSON.parse(body));
  } catch {
    throw new AiError("bad_response");
  }
}

const openAiModels = z.object({ data: z.array(z.object({ id: z.string() })) });
const ollamaModels = z.object({ models: z.array(z.object({ name: z.string() })) });

/**
 * モデルの一覧の応答を読む。
 * @returns モデルの名前。名前の順に並べる
 * @throws {AiError} 応答を使えないとき
 */
export function readModels({ service }: AiTarget, reply: AiReply): string[] {
  const names =
    service === "openai"
      ? parseReply(reply, openAiModels).data.map(({ id }) => id)
      : parseReply(reply, ollamaModels).models.map(({ name }) => name);
  return [...new Set(names)]
    .filter((name) => name !== "" && name.length <= MAX_MODEL_NAME)
    .sort()
    .slice(0, MAX_MODELS);
}

const openAiAnswer = z.object({
  status: z.literal("completed"),
  output: z.array(
    z.object({
      type: z.string(),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })).nullish(),
    }),
  ),
});
const ollamaAnswer = z.object({ done_reason: z.literal("stop"), message: z.object({ content: z.string() }) });

/**
 * 用法の応答から、モデルの答えの文字を取り出す。答えそのものは `readAnswer` で調べる。
 * @throws {AiError} 途中で切れたか、断られたか、大きすぎるとき
 */
export function readDosageText({ service }: AiTarget, reply: AiReply): string {
  if ("body" in reply && reply.body.length > MAX_ANSWER_LENGTH) throw new AiError("bad_response");
  if (service === "ollama") return parseReply(reply, ollamaAnswer).message.content;
  const messages = parseReply(reply, openAiAnswer).output.filter(({ type }) => type === "message");
  const [part, ...rest] = messages.flatMap(({ content }) => content ?? []);
  // 断りの文（`refusal`）は、答えとして読まない。
  if (part?.type !== "output_text" || part.text === undefined || rest.length > 0) throw new AiError("bad_response");
  return part.text;
}
