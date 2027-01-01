"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import {
  notificationSettingsSchema,
  SMTP_SECURITIES,
  type NotificationSettings,
  type SmtpInput,
  type SmtpSecurity,
} from "../../contract/notification.ts";
import { accountParent } from "../account/account-groups.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction, useResource } from "../api.ts";
import {
  Button,
  CheckField,
  ChoiceField,
  DangerButton,
  ErrorMessage,
  LoadingState,
  PasswordField,
  TextField,
} from "../ui/controls.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { NOTICE } from "../ui/styles.ts";
import { SendingStatus } from "./sending-status.tsx";

/** 守り方ごとの、よく使われるポート。守り方を選んだときに入れておく。 */
const PORTS: Readonly<Record<SmtpSecurity, string>> = { tls: "465", starttls: "587", none: "25" };

/**
 * メールサーバーを決めるフォーム（R-33）。
 * @param props.onSaved 保存したときに呼ばれる
 */
function SmtpForm({ smtp, onSaved }: { smtp: NotificationSettings["smtp"]; onSaved: () => void }) {
  const t = useTranslations("Notifications");
  const { pending, error, run } = useAction();
  const [host, setHost] = useState(smtp?.host ?? "");
  const [security, setSecurity] = useState<SmtpSecurity>(smtp?.security ?? "tls");
  const [port, setPort] = useState(String(smtp?.port ?? PORTS.tls));
  const [usesLogin, setUsesLogin] = useState(smtp ? smtp.userName !== null : true);
  const [userName, setUserName] = useState(smtp?.userName ?? "");
  const [password, setPassword] = useState("");
  const [sender, setSender] = useState(smtp?.sender ?? "");

  const connection = {
    host: host.trim(),
    port: Number(port),
    security,
    userName: usesLogin ? userName.trim() : null,
    sender: sender.trim(),
  };
  // つなぐ相手か守り方を変えたら、保存したパスワードは使えない（S-30）。
  const canKeepPassword =
    smtp !== null &&
    smtp.hasPassword &&
    (["host", "port", "security", "userName"] as const).every((key) => smtp[key] === connection[key]);

  function choose(next: SmtpSecurity) {
    // 自分で決めたポートは、守り方を変えても残す。
    if (port === PORTS[security]) setPort(PORTS[next]);
    setSecurity(next);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const input: SmtpInput = { ...connection, ...(usesLogin && password && { password }) };
    void run(async () => {
      await callApi("PUT", "/account/notifications/smtp", input);
      setPassword("");
      onSaved();
    });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={save}>
      <TextField
        autoCapitalize="none"
        autoComplete="off"
        inputMode="url"
        label={t("host")}
        maxLength={253}
        onChange={(event) => setHost(event.target.value)}
        placeholder="smtp.example.com"
        required
        spellCheck={false}
        value={host}
      />
      <ChoiceField
        columns="grid-cols-1 sm:grid-cols-3"
        label={t("security")}
        onChange={choose}
        options={SMTP_SECURITIES.map((value) => ({ value, label: t(`securities.${value}`) }))}
        value={security}
      />
      {security === "none" && (
        <p className={NOTICE} role="note">
          {t("plain")}
        </p>
      )}
      <TextField
        label={t("port")}
        max={65535}
        min={1}
        onChange={(event) => setPort(event.target.value)}
        required
        type="number"
        value={port}
      />
      <CheckField checked={usesLogin} label={t("usesLogin")} onChange={(event) => setUsesLogin(event.target.checked)} />
      {usesLogin && (
        <>
          <TextField
            autoCapitalize="none"
            autoComplete="off"
            label={t("userName")}
            maxLength={500}
            onChange={(event) => setUserName(event.target.value)}
            required
            spellCheck={false}
            value={userName}
          />
          <PasswordField
            // medoteh のパスワードを、ブラウザがここに入れないようにする。
            autoComplete="new-password"
            label={t("password")}
            maxLength={500}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={canKeepPassword ? t("passwordSaved") : undefined}
            required={!canKeepPassword}
            value={password}
          />
          <p className="text-sm text-sub">{t("passwordHelp")}</p>
        </>
      )}
      <TextField
        autoComplete="off"
        label={t("sender")}
        maxLength={254}
        onChange={(event) => setSender(event.target.value)}
        required
        type="email"
        value={sender}
      />
      <ErrorMessage code={error} />
      <Button disabled={pending} primary type="submit">
        {t("save")}
      </Button>
    </form>
  );
}

/** 送信に使うメールサーバーの画面（R-33）。 */
export function SmtpSettings() {
  const t = useTranslations("Notifications");
  const { accountLayout } = useSession().user.display;
  const { data, error: loadError, reload } = useResource("/account/notifications", notificationSettingsSchema);
  /** テストメールの後の設定。読み直すまでの間は、こちらを見せる。 */
  const [tested, setTested] = useState<NotificationSettings>();
  const { pending, error, run } = useAction();
  const settings = tested ?? data;
  /** 設定を変えた後に、保存された内容を読み直す。 */
  const refresh = () => {
    setTested(undefined);
    reload();
  };

  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "notifications")} title={t("server")} />
      <p>{t("serverHelp")}</p>
      {!settings ? (
        <LoadingState error={loadError} reload={reload} />
      ) : (
        <>
          <SendingStatus onServerScreen onTested={setTested} settings={settings} />
          {/* 消したときは、入力も初めの状態に戻す。 */}
          <SmtpForm key={settings.smtp ? "saved" : "new"} onSaved={refresh} smtp={settings.smtp} />
          <ErrorMessage code={error} />
          {settings.smtp && (
            <DangerButton
              disabled={pending}
              onClick={() =>
                run(async () => {
                  await callApi("DELETE", "/account/notifications/smtp");
                  refresh();
                })
              }
            >
              {t("delete")}
            </DangerButton>
          )}
        </>
      )}
    </>
  );
}
