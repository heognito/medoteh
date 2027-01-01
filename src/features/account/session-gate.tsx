"use client";

import { NextIntlClientProvider, useLocale, useTranslations } from "next-intl";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { sessionSchema, type CurrentUser } from "../../contract/account.ts";
import { callApi, UNAUTHENTICATED_EVENT, useAction, useResource } from "../api.ts";
import { ApplyDisplay } from "../display/apply-display.tsx";
import { ApplyLocale } from "../locale/apply-locale.tsx";
import { AutoTimeZone } from "../time-zone/auto-time-zone.tsx";
import { Button, ErrorMessage, LoadingState, PasswordField } from "../ui/controls.tsx";
import { Navigation } from "../ui/navigation.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { NOTICE } from "../ui/styles.ts";
import { RecoveryCodeButton } from "./issued-codes.tsx";
import { ApiForm, LoginForm, NewPasswordField, SetupForm } from "./login-forms.tsx";
import { ReauthenticationDialog } from "./reauthentication-dialog.tsx";

const SessionContext = createContext<{
  user: CurrentUser;
  version: string | null;
  reload: () => Promise<void>;
} | null>(null);

/**
 * ログイン中の利用者と、ログインの状態を読み直す関数を返す。
 * 今の値をもとに保存する画面では、保存した後に `await reload()` で新しい値を待つ。
 * @throws {Error} {@link SessionGate} の外で使ったとき
 */
export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("SessionGate の外で useSession を使った");
  return session;
}

/** 管理者がパスワードを再設定したことを、本人に知らせる。 */
function PasswordResetNotice({ onAcknowledged }: { onAcknowledged: () => void }) {
  const t = useTranslations("Account");
  const { pending, error, run } = useAction();
  return (
    <section className={NOTICE}>
      <p>{t("resetNotice")}</p>
      <ErrorMessage code={error} />
      <Button
        disabled={pending}
        onClick={() =>
          run(async () => {
            await callApi("DELETE", "/session/notice");
            onAcknowledged();
          })
        }
      >
        {t("resetAcknowledge")}
      </Button>
    </section>
  );
}

/** 管理者が決めたか、短すぎるパスワードを、本人のものに変える画面。変えるまで、ほかの画面は使えない。 */
function RequiredPasswordChange({ onDone }: { onDone: () => void }) {
  const t = useTranslations("Account");
  return (
    <>
      <PageHeader title={t("mustChangeTitle")} />
      <p>{t("mustChangeHelp")}</p>
      <ApiForm onDone={onDone} request={["PUT", "/account/password"]} submitLabel={t("changePassword")}>
        <PasswordField autoComplete="current-password" label={t("currentPassword")} name="currentPassword" required />
        <NewPasswordField label={t("newPassword")} name="newPassword" />
      </ApiForm>
    </>
  );
}

/** 復旧コードを受け取る画面（S-15）。受け取るまで、ほかの画面を出さない。 */
function RecoveryCodeIssue({ onDone }: { onDone: () => void }) {
  const t = useTranslations("Account");
  return (
    <>
      <PageHeader title={t("recoveryTitle")} />
      <p>{t("recoveryHelp")}</p>
      <RecoveryCodeButton label={t("recoveryIssue")} onSaved={onDone} />
    </>
  );
}

/**
 * ログインしている人だけに中身を見せる。していなければ、ログインか初期設定の画面を出す。
 * これは表示の切り替えにすぎない。記録を守るのは、API の権限の判定である。
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const { data: session, error, reload } = useResource("/session", sessionSchema);

  useEffect(() => {
    window.addEventListener(UNAUTHENTICATED_EVENT, reload);
    return () => window.removeEventListener(UNAUTHENTICATED_EVENT, reload);
  }, [reload]);

  if (!session) return <LoadingState error={error} reload={reload} />;
  if (session.state === "setup") return <SetupForm onDone={reload} />;
  if (!session.user) return <LoginForm onDone={reload} />;
  if (session.user.mustChangePassword) return <RequiredPasswordChange onDone={reload} />;
  if (session.user.needsRecoveryCode) {
    return (
      <>
        <RecoveryCodeIssue onDone={reload} />
        <ReauthenticationDialog user={session.user} />
      </>
    );
  }
  return (
    <SessionContext value={{ user: session.user, version: session.version, reload }}>
      <ApplyDisplay display={session.user.display} />
      <ApplyLocale locale={session.user.locale} />
      <AutoTimeZone onChanged={reload} timeZone={session.user.timeZone} />
      <ReauthenticationDialog user={session.user} />
      {session.user.passwordWasReset && <PasswordResetNotice onAcknowledged={reload} />}
      {/* 日時を、本人のタイムゾーンで見せる（ADR-0015）。文言は外側の設定を引き継ぐ。 */}
      <NextIntlClientProvider locale={locale} timeZone={session.user.timeZone.name}>
        {children}
      </NextIntlClientProvider>
      {/* メニューは画面の下に重なるので、最後の内容が隠れないように、その分を空ける。 */}
      <div className="mt-auto h-16 shrink-0 side:hidden" />
      <Navigation />
    </SessionContext>
  );
}
