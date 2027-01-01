"use client";

import { useTranslations } from "next-intl";
import type { TodaySettings } from "../../contract/account.ts";
import { TODAY_ORDERS } from "../../domain/display.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage, Select } from "../ui/controls.tsx";

/** 「今日」の回の並び順を選ぶ欄（R-19a）。毎日開く画面で場所を取らないよう、1 行に収める。選ぶとすぐに保存する。 */
export function OrderField() {
  const t = useTranslations("Today");
  const {
    user: { today },
    reload,
  } = useSession();
  const { pending, error, run } = useAction();
  return (
    <>
      <label className="flex min-w-0 items-center gap-2 text-sm font-bold">
        <span className="shrink-0">{t("order")}</span>
        <Select
          disabled={pending}
          onChange={(event) => {
            const order = event.target.value as TodaySettings["order"];
            void run(async () => {
              await callApi("PUT", "/account/today", { order });
              reload();
            });
          }}
          value={today.order}
        >
          {TODAY_ORDERS.map((order) => (
            <option key={order} value={order}>
              {t(`orders.${order}`)}
            </option>
          ))}
        </Select>
      </label>
      <ErrorMessage code={error} />
    </>
  );
}
