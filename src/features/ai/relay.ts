import {
  aiCheckSchema,
  aiModelsSchema,
  aiSuggestionSchema,
  type AiCheck,
  type AiModels,
  type AiModelsInput,
  type AiRelayed,
  type AiReply,
  type AiRequest,
  type AiSettings,
  type AiSuggestion,
  type AiSuggestionInput,
} from "../../contract/ai.ts";
import { ApiError, callApi } from "../api.ts";

/** API に渡せる応答の長さ。API の入力の上限（1 MB）より短くする。 */
const MAX_REPLY_LENGTH = 500_000;

/** 設定がほかの画面で変わり続けても、いつまでも送り直さないための上限。 */
const MAX_ATTEMPTS = 3;

/** サーバーが組み立てた要求を、中身を変えずに AI のサービスへ送る（ADR-0011）。応答は調べず、サーバーに任せる。 */
async function sendFromBrowser(
  { url, method, headers, body, timeoutSeconds }: AiRequest,
  abort?: AbortSignal,
): Promise<AiReply> {
  const timeout = AbortSignal.timeout(timeoutSeconds * 1000);
  const signal = abort ? AbortSignal.any([timeout, abort]) : timeout;
  try {
    const response = await fetch(url, {
      method,
      headers,
      body,
      signal,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    const text = await response.text();
    // 大きすぎるものは、読めない応答として扱わせる。
    return { status: response.status, body: text.length > MAX_REPLY_LENGTH ? "" : text };
  } catch {
    return { failure: timeout.aborted ? "timeout" : "blocked" };
  }
}

/**
 * サーバーに答えを求める。ブラウザが送る設定なら、頼まれた要求を送り、応答を付けて求め直す。
 * @param ask サーバーを呼ぶ処理
 * @param abort 途中でやめる知らせ
 * @throws {ApiError} API が失敗を返したとき
 */
async function askThroughRelay<Answer extends Pick<AiCheck, "relay">>(
  ask: (relayed: AiRelayed) => Promise<Answer>,
  abort?: AbortSignal,
): Promise<Answer> {
  let relayed: AiRelayed = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const answer = await ask(relayed);
    if (!answer.relay) return answer;
    relayed = { version: answer.relay.version, reply: await sendFromBrowser(answer.relay.request, abort) };
  }
  throw new ApiError("internal");
}

/**
 * 保存した接続先を確かめる。
 * @returns 結果の入った、新しい設定
 * @throws {ApiError} API が失敗を返したとき。AI に届かないことは、結果として返る
 */
export async function checkConnection(): Promise<AiSettings> {
  const { settings } = await askThroughRelay(async (relayed) =>
    aiCheckSchema.parse(await callApi("POST", "/account/ai/check", { relayed })),
  );
  return settings;
}

/**
 * QR の薬 1 つの、用法の候補を求める。
 * @param signal 途中でやめる知らせ
 * @throws {ApiError} API が失敗を返したとき。AI に届かないことは、`failure` で返る
 */
export const requestSuggestion = (
  input: Omit<AiSuggestionInput, "relayed">,
  signal: AbortSignal,
): Promise<AiSuggestion> =>
  askThroughRelay(
    async (relayed) =>
      aiSuggestionSchema.parse(await callApi("POST", "/ai-suggestions", { ...input, relayed }, signal)),
    signal,
  );

/**
 * 入力の途中の接続先で、使えるモデルを調べる。
 * @throws {ApiError} API が失敗を返したとき。AI に届かないことは、`failure` で返る
 */
export async function listModels(input: Omit<AiModelsInput, "reply">): Promise<AiModels> {
  const ask = async (reply: AiReply | null) =>
    aiModelsSchema.parse(await callApi("POST", "/account/ai/models", { ...input, reply }));
  const found = await ask(null);
  return found.request ? ask(await sendFromBrowser(found.request)) : found;
}
