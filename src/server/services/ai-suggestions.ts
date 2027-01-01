import { AI_CONCURRENCY, type AiFailure, type AiSuggestion, type AiSuggestionInput } from "../../contract/ai.ts";
import { AiError } from "../ai/error.ts";
import { buildInput } from "../ai/prompt.ts";
import { inTurn } from "../ai/turns.ts";
import { getDatabase } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { findAiSettings, recordAiCheck } from "../repositories/ai-settings.ts";
import { askDosage, type ConnectedRow } from "./ai-settings.ts";
import { readCodeMedication } from "./codes.ts";

/** 設定を直すまで続く失敗。接続チェックの合格を取り消す。時間切れや混雑では取り消さない。 */
const LASTING_FAILURES: readonly (AiFailure | null)[] = ["unauthorized", "not_found"];

/**
 * 働かせてよい設定を返す。ON、設定済み、チェックに合格の 3 つが揃ったときだけとする（R-28b）。
 * @throws {AppError} 揃っていなければ `not_found`
 */
function activeSettings(userId: number): ConnectedRow {
  const row = findAiSettings(getDatabase(), userId);
  const isPassed = row?.checkedAt && row.checkFailure === null;
  if (!row?.enabled || !row.connection || !isPassed) throw new AppError("not_found");
  return { ...row, connection: row.connection };
}

/**
 * QR の薬 1 つの用法を AI に読ませ、候補を作る（R-28）。
 * AI に渡す内容は、画面から受け取らず、QR を読み直して作る。候補も AI の答えも保存しない。
 * @param signal 画面が待つのをやめたことの知らせ。AI への要求も打ち切る
 * @returns 候補か、使えなかった理由。AI に渡せない薬か、「分からない」という答えなら、どちらも `null`。
 *   ブラウザが送る設定では、先に要求だけを返す
 * @throws {AppError} 働かせてよい設定でなければ `not_found`。ほかに、{@link readCodeMedication} と {@link askDosage} と同じもの
 */
export async function suggestDosage(
  userId: number,
  { codes, record, medication: index, relayed }: AiSuggestionInput,
  signal: AbortSignal,
): Promise<AiSuggestion> {
  const { service } = activeSettings(userId).connection;
  const medication = readCodeMedication(codes, record, index);
  const input = buildInput(medication);
  if (!input) return { dosage: null, failure: null, relay: null };
  try {
    return await inTurn(userId, AI_CONCURRENCY[service], signal, async () => {
      // 待つ間に OFF にしたら、もう送らない。
      const row = activeSettings(userId);
      const suggestion = await askDosage(row, medication, input, relayed, signal);
      const { failure } = suggestion;
      if (LASTING_FAILURES.includes(failure)) recordAiCheck(getDatabase(), userId, row.version, new Date(), failure);
      return suggestion;
    });
  } catch (error) {
    if (error instanceof AiError) return { dosage: null, failure: error.failure, relay: null };
    throw error;
  }
}
