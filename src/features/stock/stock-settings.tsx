"use client";

import { useTranslations } from "next-intl";
import type { StockSettings as Settings } from "../../contract/account.ts";
import { OVERDUE_MINUTES } from "../../domain/schedule.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage, SelectField, SwitchField } from "../ui/controls.tsx";

/** 手動の管理の ON と OFF（R-15）と、押し忘れを知らせるまでの時間（R-14）。変えるとすぐに保存する。 */
export function StockSettings() {
  const t = useTranslations("Stock");
  const {
    user: { stock },
    reload,
  } = useSession();
  const { pending, error, run } = useAction();
  const save = (changes: Partial<Settings>) =>
    run(async () => {
      await callApi("PUT", "/account/stock", { ...stock, ...changes });
      // 新しい値が届くまで、欄を押せないままにする。先に次を変えられると、古い値で上書きしてしまう。
      await reload();
    });
  return (
    <>
      <SwitchField
        checked={stock.manual}
        disabled={pending}
        label={t("manual")}
        onChange={(event) => void save({ manual: event.target.checked })}
      />
      <p className="text-sm text-sub">{t("manualHelp")}</p>
      {/* OFF の間は知らせないので、選んでも何も変わらない。 */}
      {stock.manual && (
        <>
          <SelectField
            disabled={pending}
            label={t("overdue")}
            onChange={(event) =>
              void save({ overdueMinutes: Number(event.target.value) as Settings["overdueMinutes"] })
            }
            value={stock.overdueMinutes}
          >
            {OVERDUE_MINUTES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes < 60 ? t("minutes", { count: minutes }) : t("hours", { count: minutes / 60 })}
              </option>
            ))}
          </SelectField>
          <p className="text-sm text-sub">{t("overdueHelp")}</p>
        </>
      )}
      <ErrorMessage code={error} />
    </>
  );
}
