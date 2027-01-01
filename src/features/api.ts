import { useCallback, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { errorSchema, type ErrorCode } from "../contract/error.ts";

/** ログインが切れたことを {@link SessionGate} に知らせるイベントの名前。 */
export const UNAUTHENTICATED_EVENT = "medoteh:unauthenticated";

/** 本人確認の画面を出し、済んだら `true`、やめたら `false` を返す関数。{@link setReauthenticator} で登録する。 */
let reauthenticate: (() => Promise<boolean>) | undefined;

/**
 * 本人確認の画面を登録する。どの画面の操作でも、API が求めたときに同じ画面を出すために使う。
 * @param handler 登録する関数。`undefined` なら登録を外す
 */
export function setReauthenticator(handler: (() => Promise<boolean>) | undefined): void {
  reauthenticate = handler;
}

/** 画面が見せる失敗の種類。`network` は応答を受け取れなかったこと、`unreadable_image` は選んだ画像を開けないこと、`repeated_code` はもう読んだ QR だけだったこと、`passkey_failed` は端末でパスキーを使えなかったこと、`passkey_exists` は端末にもう登録してあることを表す。 */
type FailureCode = ErrorCode | "network" | "unreadable_image" | "repeated_code" | "passkey_failed" | "passkey_exists";

/** API の失敗と、端末の中での読み取りの失敗。 */
export class ApiError extends Error {
  readonly code: FailureCode;

  /** @param code 失敗の種類。文言は `messages/` の `Errors` にある */
  constructor(code: FailureCode) {
    super(code);
    this.code = code;
  }
}

/**
 * API を呼ぶ。本人確認を求められたら、その画面を出し、済んだ後に 1 回だけ送り直す。
 * @param method HTTP メソッド
 * @param path `/api/v1` の後ろの部分
 * @param body 送る値。なければ本文を付けない
 * @param signal 途中でやめる知らせ。やめたときは `network` の失敗になる
 * @returns 応答の本文。ないときは `undefined`
 * @throws {ApiError} 接続できないか、API が失敗を返したとき
 */
export async function callApi(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  let value: unknown;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      cache: "no-store",
      ...(signal && { signal }),
      ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    value = response.status === 204 ? undefined : await response.json();
  } catch {
    throw new ApiError("network");
  }
  if (response.ok) return value;
  const parsed = errorSchema.safeParse(value);
  const code = parsed.success ? parsed.data.error.code : "internal";
  if (code === "reauthentication_required" && (await reauthenticate?.())) return callApi(method, path, body, signal);
  if (code === "unauthenticated") window.dispatchEvent(new Event(UNAUTHENTICATED_EVENT));
  throw new ApiError(code);
}

/** 失敗を、表示用のコードに直す。 */
export function errorCodeOf(error: unknown): ApiError["code"] {
  return error instanceof ApiError ? error.code : "internal";
}

/**
 * API から値を読み、部品の状態として持つ。
 * @param path `/api/v1` の後ろの部分
 * @param schema 応答の定義。部品の外で定義した、変わらない値を渡す
 * @returns 読んだ値、失敗の種類、読み直す関数。`reload` は、呼んだ後に始めた読み込みが終わると終わる。
 *   読み込みに失敗しても例外を投げず、`error` で知らせる
 */
export function useResource<Schema extends z.ZodType>(path: string, schema: Schema) {
  const [data, setData] = useState<z.infer<Schema>>();
  const [error, setError] = useState<ApiError["code"]>();
  const [version, setVersion] = useState(0);
  /** 終わりを待っている `reload` に、終わったことを知らせる関数。 */
  const waiting = useRef(new Set<() => void>());

  useEffect(() => {
    // この読み込みより後に呼ばれた reload は、古い値で終わらせないよう、次の読み込みに任せる。
    const served = [...waiting.current];
    // 先に始めた読み込みが後から終わっても、新しい結果を上書きさせない。
    let current = true;
    callApi("GET", path)
      .then((value) => {
        const parsed = schema.parse(value);
        if (!current) return;
        setData(parsed);
        setError(undefined);
      })
      .catch((reason: unknown) => {
        if (current) setError(errorCodeOf(reason));
      })
      .finally(() => {
        // 途中で新しい読み込みに替わったら、そちらが代わりに知らせる。
        if (!current) return;
        for (const finish of served) {
          waiting.current.delete(finish);
          finish();
        }
      });
    return () => {
      current = false;
    };
  }, [path, schema, version]);

  const reload = useCallback(
    () =>
      new Promise<void>((resolve) => {
        waiting.current.add(resolve);
        setVersion((value) => value + 1);
      }),
    [],
  );
  return { data, error, reload };
}

/**
 * ボタンやフォームから始める処理の、実行中と失敗の状態を持つ。
 * @returns `run` は処理を実行し、成功したかを返す。実行中に重ねて呼ばれたら何もしない
 */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError["code"]>();

  async function run(action: () => Promise<void>): Promise<boolean> {
    if (pending) return false;
    setPending(true);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (reason) {
      setError(errorCodeOf(reason));
      return false;
    } finally {
      setPending(false);
    }
  }

  return { pending, error, run };
}
