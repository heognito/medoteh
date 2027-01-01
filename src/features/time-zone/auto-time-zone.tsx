"use client";

import { useEffect } from "react";
import type { TimeZone } from "../../contract/account.ts";
import { callApi } from "../api.ts";
import { detectTimeZone, isSameTimeZone } from "./detect-time-zone.ts";

/**
 * 「自動」を選んだ人のタイムゾーンを、アプリを開いたときと、画面に戻ったときに合わせる。
 * @param props.onChanged 保存した後に呼ばれる
 */
export function AutoTimeZone({ timeZone: { name, auto }, onChanged }: { timeZone: TimeZone; onChanged: () => void }) {
  useEffect(() => {
    if (!auto) return;
    // 調べている間に設定が変わったら、古い結果で上書きしない。
    let current = true;
    const update = async () => {
      if (document.visibilityState !== "visible") return;
      const detected = await detectTimeZone(false);
      if (!current || isSameTimeZone(detected.name, name)) return;
      try {
        await callApi("PUT", "/account/time-zone", { name: detected.name, auto });
        onChanged();
      } catch {
        // 利用者が始めた操作ではないので、失敗を見せない。次に画面へ戻ったときに、もう一度試す。
      }
    };
    void update();
    document.addEventListener("visibilitychange", update);
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", update);
    };
  }, [name, auto, onChanged]);
  return null;
}
