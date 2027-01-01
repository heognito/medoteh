import { useEffect, useState } from "react";
import { AI_CONCURRENCY, aiSettingsSchema, type AiSuggestion } from "../../contract/ai.ts";
import type { CodeRecord } from "../../contract/code.ts";
import { dosageKindOf } from "../../domain/dosage.ts";
import { callApi } from "../api.ts";
import { requestSuggestion } from "./relay.ts";

/** 薬 1 つ分の、AI の答え。`error` は、AI ではなく medoteh の API を使えなかったことを表す。 */
export type AiResult = "waiting" | "error" | Pick<AiSuggestion, "dosage" | "failure">;

/** AI に渡せる薬か。用法を組み立てられない剤形と、用法の文がない薬では、初めから尋ねない。 */
const isAskable = ({ dosageForm, usage }: CodeRecord["medications"][number]) =>
  dosageKindOf(dosageForm) !== null && usage !== "";

/**
 * 確認画面を開いている間に、薬ごとの用法の候補を AI に作らせる（R-28）。画面を離れたら打ち切る。
 * @param codes QR の中身。読み直すまで変わらない値を渡す
 * @param record 確かめている記録の番号
 * @param medications その記録の薬。読み直すまで変わらない値を渡す
 * @returns 薬の番号ごとの答え。AI を使わない設定と、AI に渡せない薬では、何も入らない
 */
export function useAiSuggestions(
  codes: readonly string[],
  record: number,
  medications: CodeRecord["medications"],
): ReadonlyMap<number, AiResult> {
  const [results, setResults] = useState<ReadonlyMap<number, AiResult>>(new Map());

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    const start = async () => {
      const { enabled, connection, check } = aiSettingsSchema.parse(
        await callApi("GET", "/account/ai", undefined, signal),
      );
      if (signal.aborted || !enabled || !connection || !check || check.failure !== null) return;
      const queue = [...medications.keys()].filter((index) => isAskable(medications[index]!));
      setResults(new Map(queue.map((index) => [index, "waiting"])));
      /** 残りがなくなるまで、1 つずつ尋ねる。 */
      const work = async () => {
        for (let index = queue.shift(); index !== undefined; index = queue.shift()) {
          const medication = index;
          const result = await requestSuggestion({ codes: [...codes], record, medication }, signal).catch(
            () => "error" as const,
          );
          if (signal.aborted) return;
          setResults((current) => new Map(current).set(medication, result));
        }
      };
      await Promise.all(Array.from({ length: AI_CONCURRENCY[connection.service] }, work));
    };
    // 設定を読めなくても、規則による候補と手での入力で登録できるので、知らせない。
    start().catch(() => undefined);
    return () => controller.abort();
  }, [codes, record, medications]);

  return results;
}
