"use client";

import { useFormatter, useTranslations } from "next-intl";
import { deviceListSchema, historySchema } from "../../contract/account.ts";
import { callApi, useAction, useResource } from "../api.ts";
import { Button, ErrorMessage, LoadingState } from "../ui/controls.tsx";
import { PANEL } from "../ui/styles.ts";

/** ログイン中の端末の一覧。1 台ずつ、またはまとめてログアウトさせられる（S-10）。 */
export function DeviceList() {
  const t = useTranslations("Account");
  const { data, error: loadError, reload } = useResource("/account/devices", deviceListSchema);
  const { pending, error, run } = useAction();
  if (!data) return <LoadingState error={loadError} reload={reload} />;

  const revoke = (path: string) =>
    run(async () => {
      await callApi("DELETE", path);
      reload();
    });
  return (
    <>
      <ul className="flex flex-col gap-3">
        {data.devices.map((device) => (
          <li className={PANEL} key={device.id}>
            <p className="font-bold">
              {device.device}
              {device.current && `（${t("currentDevice")}）`}
            </p>
            <p className="text-sm">{t("lastUsed", { at: new Date(device.lastUsedAt) })}</p>
            {!device.current && (
              <Button
                aria-label={t("revokeNamed", { device: device.device })}
                disabled={pending}
                onClick={() => revoke(`/account/devices/${device.id}`)}
              >
                {t("revoke")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ErrorMessage code={error} />
      {data.devices.length > 1 && (
        <Button disabled={pending} onClick={() => revoke("/account/devices")}>
          {t("revokeOthers")}
        </Button>
      )}
    </>
  );
}

/** 自分に関わる操作の履歴（S-11）。 */
export function HistoryList() {
  const t = useTranslations("Account");
  const format = useFormatter();
  const { data, error, reload } = useResource("/account/history", historySchema);
  if (!data) return <LoadingState error={error} reload={reload} />;
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {data.entries.map((entry) => (
        <li className="border-b border-line pb-2" key={entry.id}>
          <p>
            <time dateTime={entry.at}>
              {format.dateTime(new Date(entry.at), { dateStyle: "medium", timeStyle: "short" })}
            </time>{" "}
            <strong>{t(`actions.${entry.action}`)}</strong>
            {entry.byOther && `（${t("byOther")}）`}
          </p>
          <p className="text-sub">{entry.by ? t("by", { name: entry.by }) : `${entry.device} ${entry.address}`}</p>
        </li>
      ))}
    </ul>
  );
}
