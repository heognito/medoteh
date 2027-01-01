import { randomUUID } from "node:crypto";
import type {
  AiCheck,
  AiCheckInput,
  AiConnection,
  AiConnectionInput,
  AiFailure,
  AiModels,
  AiModelsInput,
  AiRelayed,
  AiReply,
  AiRequest,
  AiSettings,
  AiSuggestion,
} from "../../contract/ai.ts";
import { readAnswer } from "../ai/answer.ts";
import { AiError } from "../ai/error.ts";
import { buildInput, type AiInput, type AiMedication } from "../ai/prompt.ts";
import { sendFromServer } from "../ai/request.ts";
import {
  dosageRequest,
  modelsRequest,
  normalizeBaseUrl,
  readDosageText,
  readModels,
  type AiTarget,
} from "../ai/service.ts";
import { loadConfig } from "../config.ts";
import { getDatabase } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { findAiSettings, recordAiCheck, saveAiSettings, type AiSettingsRow } from "../repositories/ai-settings.ts";
import { seal, unseal } from "../secret-box.ts";

/** 接続先を設定してある行。 */
export type ConnectedRow = AiSettingsRow & { readonly connection: AiConnection };

/** API キーの暗号文を、本人の行だけで使えるようにするための文字列。 */
const keyContext = (userId: number) => `ai-key:${userId}`;

/** 接続チェックで送る、架空の薬。プロンプトの例にない文にし、例を写しただけの答えを合格にしない。 */
const SAMPLE: AiMedication = {
  name: "見本錠",
  kind: "prescription",
  form: "internal",
  dose: "3",
  unit: "錠",
  days: 7,
  usage: ["【分３ 毎食後服用】"],
  notes: [],
};
const SAMPLE_INPUT = buildInput(SAMPLE)!;

/** 自分の、用法の AI 自動判別の設定を返す。API キーは返さない（S-28）。 */
export function getAiSettings(userId: number): AiSettings {
  const row = findAiSettings(getDatabase(), userId);
  return {
    enabled: row?.enabled ?? false,
    access: loadConfig().aiAccess,
    connection: row?.connection ? { ...row.connection, hasApiKey: row.apiKey !== null } : null,
    check: row?.checkedAt ? { at: row.checkedAt.toISOString(), failure: row.checkFailure } : null,
  };
}

/** 用法の AI 自動判別を ON か OFF にする。OFF にしても、設定は残す。 */
export function switchAi(userId: number, enabled: boolean): void {
  saveAiSettings(getDatabase(), userId, { enabled }, randomUUID());
}

/**
 * 保存した API キーを戻す。
 * @throws {AppError} 暗号化の鍵が変わって読めなければ `api_key_required`。入れ直せば使える
 */
function openKey({ userId, apiKey }: AiSettingsRow): string | null {
  if (apiKey === null) return null;
  try {
    return unseal(apiKey, keyContext(userId));
  } catch {
    throw new AppError("api_key_required");
  }
}

/**
 * 入力から、接続先と使う API キーを決める。
 * @throws {AppError} `api_key_required`。サービスか接続先を変えたときは、保存したキーを別の相手へ送らないよう、入れ直してもらう（S-28）
 */
function toTarget(userId: number, input: Omit<AiConnectionInput, "model">): AiTarget {
  const { service, organization, project, timeoutSeconds } = input;
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const row = findAiSettings(getDatabase(), userId);
  let apiKey = input.apiKey ?? null;
  if (input.apiKey === undefined && row?.apiKey) {
    const isSameTarget = row.connection?.service === service && row.connection.baseUrl === baseUrl;
    if (!isSameTarget) throw new AppError("api_key_required");
    apiKey = openKey(row);
  }
  if (service === "openai" && apiKey === null) throw new AppError("api_key_required");
  // 組織とプロジェクトは OpenAI だけのもの。ほかの相手に、余分な情報を送らない。
  const isOpenAi = service === "openai";
  return {
    service,
    baseUrl,
    organization: isOpenAi ? organization : null,
    project: isOpenAi ? project : null,
    timeoutSeconds,
    apiKey,
  };
}

/**
 * 接続先を保存する。前の接続チェックの合格は取り消す（R-28b）。
 * @throws {AppError} `api_key_required`
 */
export function saveAiConnection(userId: number, input: AiConnectionInput): void {
  const { apiKey, ...target } = toTarget(userId, input);
  const connection: AiConnection = { ...target, model: input.model };
  const version = randomUUID();
  saveAiSettings(
    getDatabase(),
    userId,
    {
      connection,
      apiKey: apiKey === null ? null : seal(apiKey, keyContext(userId)),
      version,
      checkedAt: null,
      checkFailure: null,
    },
    version,
  );
}

/** 接続先と API キーを消し、OFF にする。 */
export function deleteAiConnection(userId: number): void {
  const version = randomUUID();
  const empty = { enabled: false, connection: null, apiKey: null, version, checkedAt: null, checkFailure: null };
  saveAiSettings(getDatabase(), userId, empty, version);
}

/** 応答を読み、使えなかった理由を返す。使えれば `null`。 */
async function failureOf(read: () => void | Promise<void>): Promise<AiFailure | null> {
  try {
    await read();
    return null;
  } catch (error) {
    if (error instanceof AiError) return error.failure;
    throw error;
  }
}

/** ブラウザが送る設定で、まだ応答がなければ、送ってもらう要求を返す。 */
const relayOf = (request: AiRequest, reply: AiReply | undefined): AiRequest | null =>
  loadConfig().aiAccess === "browser" && !reply ? request : null;

/**
 * 応答を用意する。サーバーが送る設定では、画面から届いた応答を使わない。
 * @throws {AiError} サーバーからつなげないとき
 */
const obtain = async (request: AiRequest, reply: AiReply | undefined, signal?: AbortSignal): Promise<AiReply> =>
  loadConfig().aiAccess === "browser" && reply ? reply : sendFromServer(request, signal);

/**
 * 薬 1 つの用法を AI に尋ね、答えを調べる。接続チェックと候補の作成で、同じ処理を使う。
 * @param relayed ブラウザが受け取った応答。初めは `null`
 * @param signal 待つのをやめる知らせ
 * @returns 候補か、使えなかった理由。AI が「分からない」と答えたら、どちらも `null`。ブラウザが送る設定では、先に要求だけを返す
 * @throws {AppError} API キーを読めなければ `api_key_required`
 */
export async function askDosage(
  row: ConnectedRow,
  medication: AiMedication,
  input: AiInput,
  relayed: AiRelayed,
  signal?: AbortSignal,
): Promise<AiSuggestion> {
  const target = { ...row.connection, apiKey: openKey(row) };
  const request = dosageRequest(target, input);
  // 送る間に設定が変わっていたら、前の設定への応答なので使わず、もう一度送ってもらう。
  const reply = relayed?.version === row.version ? relayed.reply : undefined;
  const relay = relayOf(request, reply);
  if (relay) return { dosage: null, failure: null, relay: { version: row.version, request: relay } };
  let dosage: AiSuggestion["dosage"] = null;
  const failure = await failureOf(async () => {
    dosage = readAnswer(readDosageText(target, await obtain(request, reply, signal)), input.usage, medication);
  });
  return { dosage, failure, relay: null };
}

/**
 * 保存した接続先に、架空の薬を本番と同じ形で送り、答えも同じ検査に通す（R-28b）。
 * @returns 新しい設定。ブラウザが送る設定では、先に要求だけを返す
 * @throws {AppError} まだ設定していなければ `not_found`。API キーを読めなければ `api_key_required`
 */
export async function checkAiConnection(userId: number, { relayed }: AiCheckInput): Promise<AiCheck> {
  const row = findAiSettings(getDatabase(), userId);
  if (!row?.connection) throw new AppError("not_found");
  const connected = { ...row, connection: row.connection };
  const { dosage, failure, relay } = await askDosage(connected, SAMPLE, SAMPLE_INPUT, relayed);
  if (relay) return { settings: getAiSettings(userId), relay };
  // 見本は迷わず読める文なので、「分からない」という答えも不合格にする。
  const result = failure ?? (dosage === null ? "wrong_answer" : null);
  recordAiCheck(getDatabase(), userId, row.version, new Date(), result);
  return { settings: getAiSettings(userId), relay: null };
}

/**
 * 使えるモデルを調べる。保存する前の内容を使い、何も保存しない。
 * @returns モデルの名前か、調べられなかった理由。ブラウザが送る設定では、先に要求だけを返す
 * @throws {AppError} `api_key_required`
 */
export async function listAiModels(userId: number, { reply, ...input }: AiModelsInput): Promise<AiModels> {
  const target = toTarget(userId, input);
  const request = modelsRequest(target);
  const relay = relayOf(request, reply ?? undefined);
  if (relay) return { models: [], failure: null, request: relay };
  let models: string[] = [];
  const failure = await failureOf(async () => {
    models = readModels(target, await obtain(request, reply ?? undefined));
  });
  return { models, failure, request: null };
}
