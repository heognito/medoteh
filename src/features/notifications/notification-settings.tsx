"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import {
  LOW_STOCK_DAYS,
  notificationSettingsSchema,
  type NotificationInput,
  type NotificationSettings as Settings,
} from "../../contract/notification.ts";
import { callApi, useAction, useResource } from "../api.ts";
import { Button, ErrorMessage, LoadingState, SelectField, SwitchField, TextField } from "../ui/controls.tsx";
import { SendingStatus } from "./sending-status.tsx";

/** 残量を知らせ始める日数の選択肢。 */
const DAYS = Array.from(
  { length: LOW_STOCK_DAYS.max - LOW_STOCK_DAYS.min + 1 },
  (_, index) => LOW_STOCK_DAYS.min + index,
);

/**
 * 通知の設定（R-32 から R-35b）。宛先のほかは、変えるとすぐに保存する。
 * @param props.serverLink メールサーバーの設定の画面へのリンク。見せ方が分類によって違うので、外から受け取る
 */
export function NotificationSettings({ serverLink }: { serverLink: ReactNode }) {
  const { data, error, reload } = useResource("/account/notifications", notificationSettingsSchema);
  if (!data) return <LoadingState error={error} reload={reload} />;
  return <SettingsForm initial={data} serverLink={serverLink} />;
}

/** 読み込んだ後の、設定の中身。 */
function SettingsForm({ initial, serverLink }: { initial: Settings; serverLink: ReactNode }) {
  const t = useTranslations("Notifications");
  const [settings, setSettings] = useState(initial);
  const [address, setAddress] = useState(initial.address ?? "");
  const { pending, error, run } = useAction();

  const save = (changes: Partial<NotificationInput>) =>
    run(async () => {
      const { enabled, address, doses, lowStock, lowStockDays, hideNames } = { ...settings, ...changes };
      const input: NotificationInput = { enabled, address, doses, lowStock, lowStockDays, hideNames };
      await callApi("PUT", "/account/notifications", input);
      setSettings((current) => ({ ...current, ...input }));
    });
  /** 入と切だけを変えるスイッチ。 */
  const toggle = (key: "enabled" | "doses" | "lowStock") => (
    <SwitchField
      checked={settings[key]}
      disabled={pending}
      label={t(key)}
      onChange={(event) => void save({ [key]: event.target.checked })}
    />
  );

  return (
    <>
      {toggle("enabled")}
      <p className="text-sm text-sub">{t("enabledHelp")}</p>
      <SendingStatus onTested={setSettings} settings={settings} />
      {serverLink}
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save({ address: address.trim() || null });
        }}
      >
        <TextField
          autoComplete="email"
          label={t("address")}
          maxLength={254}
          onChange={(event) => setAddress(event.target.value)}
          type="email"
          value={address}
        />
        <Button disabled={pending || address.trim() === (settings.address ?? "")} type="submit">
          {t("saveAddress")}
        </Button>
      </form>
      {toggle("doses")}
      {toggle("lowStock")}
      {settings.lowStock && (
        <>
          <SelectField
            disabled={pending}
            label={t("lowStockDays")}
            onChange={(event) => void save({ lowStockDays: Number(event.target.value) })}
            value={settings.lowStockDays}
          >
            {DAYS.map((count) => (
              <option key={count} value={count}>
                {t("days", { count })}
              </option>
            ))}
          </SelectField>
          <p className="text-sm text-sub">{t("lowStockHelp")}</p>
        </>
      )}
      <SwitchField
        checked={!settings.hideNames}
        disabled={pending}
        label={t("showNames")}
        onChange={(event) => void save({ hideNames: !event.target.checked })}
      />
      <p className="text-sm text-sub">{t("showNamesHelp")}</p>
      <ErrorMessage code={error} />
    </>
  );
}
