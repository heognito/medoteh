"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { z } from "zod";
import { managedUserListSchema, type managedUserSchema, type updateUserInputSchema } from "../../contract/account.ts";
import { accountParent } from "./account-groups.ts";
import { callApi, useAction, useResource } from "../api.ts";
import { Button, CheckField, DangerButton, ErrorMessage, LoadingState, TextField } from "../ui/controls.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { PANEL, SUMMARY } from "../ui/styles.ts";
import { ApiForm, NewLoginNameField, NewPasswordField } from "./login-forms.tsx";
import { ServerWarnings } from "./server-warnings.tsx";
import { useSession } from "./session-gate.tsx";

type ManagedUser = z.infer<typeof managedUserSchema>;

/** アカウントに対する操作。影響の大きいものは、確認の欄に印を付けるまで押せない。 */
function UserActions({
  user,
  recoveryCodeRequired,
  onChanged,
}: {
  user: ManagedUser;
  recoveryCodeRequired: boolean;
  onChanged: (message?: string) => void;
}) {
  const t = useTranslations("Users");
  const { pending, error, run } = useAction();
  const [confirmed, setConfirmed] = useState(false);
  const path = `/users/${user.id}`;

  const send = (method: string, body?: z.infer<typeof updateUserInputSchema>) =>
    run(async () => {
      await callApi(method, path, body);
      setConfirmed(false);
      onChanged();
    });
  const recoveryField = recoveryCodeRequired && (
    <TextField autoCapitalize="characters" autoComplete="off" label={t("recoveryCode")} name="recoveryCode" />
  );

  if (user.purgeAt) {
    return (
      <>
        <ErrorMessage code={error} />
        <Button disabled={pending} onClick={() => send("PATCH", { restore: true })}>
          {t("restore")}
        </Button>
      </>
    );
  }
  return (
    <>
      <ErrorMessage code={error} />
      {user.locked && (
        <Button disabled={pending} onClick={() => send("PATCH", { unlock: true })} primary>
          {t("unlock")}
        </Button>
      )}
      <Button disabled={pending} onClick={() => send("PATCH", { disabled: !user.disabled })}>
        {t(user.disabled ? "enable" : "disable")}
      </Button>
      <details>
        <summary className={SUMMARY}>{t("reset")}</summary>
        <ApiForm
          onDone={() => onChanged(t("resetDone", { name: user.loginName }))}
          request={["PATCH", path]}
          submitLabel={t("reset")}
        >
          <NewPasswordField label={t("initialPassword")} name="password" />
          {recoveryField}
        </ApiForm>
      </details>
      <details>
        <summary className={SUMMARY}>{t("more")}</summary>
        <div className="flex flex-col gap-3">
          <CheckField
            checked={confirmed}
            label={t("confirm", { name: user.loginName })}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <Button disabled={pending || !confirmed} onClick={() => send("PATCH", { isAdmin: !user.isAdmin })}>
            {t(user.isAdmin ? "revoke" : "grant")}
          </Button>
          {user.totpEnabled && (
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const recoveryCode = new FormData(event.currentTarget).get("recoveryCode");
                void send("PATCH", { removeTotp: true, ...(recoveryCode && { recoveryCode: String(recoveryCode) }) });
              }}
            >
              {recoveryField}
              <Button disabled={pending || !confirmed} type="submit">
                {t("removeTotp")}
              </Button>
            </form>
          )}
          <DangerButton disabled={pending || !confirmed} onClick={() => send("DELETE")}>
            {t("delete")}
          </DangerButton>
        </div>
      </details>
    </>
  );
}

/** アカウント 1 件。自分自身には、操作を出さない。 */
function UserItem({ user, ...actions }: Parameters<typeof UserActions>[0]) {
  const t = useTranslations("Users");
  const session = useSession();
  const notes = [
    ...(user.isAdmin ? [t("administrator")] : []),
    ...(user.disabled ? [t("disabled")] : []),
    ...(user.locked ? [t("locked")] : []),
    t(user.totpEnabled ? "totp" : "noTotp"),
    ...(user.purgeAt ? [t("deleted", { at: new Date(user.purgeAt) })] : []),
  ];
  return (
    <li className={PANEL}>
      <p className="text-lg font-bold break-words">{user.loginName}</p>
      <ul className="flex flex-wrap gap-2 text-sm">
        {notes.map((note) => (
          <li className="rounded-field border border-line px-2 py-1" key={note}>
            {note}
          </li>
        ))}
      </ul>
      {user.id !== session.user.id && <UserActions user={user} {...actions} />}
    </li>
  );
}

/** 管理者が、アカウントとサーバーの状態を管理する画面（R-40、R-47、R-48）。 */
export function UserManagement() {
  const t = useTranslations();
  const { accountLayout } = useSession().user.display;
  const { data, error, reload } = useResource("/users", managedUserListSchema);
  const [message, setMessage] = useState<string>();

  /** 一覧を読み直し、あれば結果を知らせる。 */
  function refresh(text?: string) {
    setMessage(text);
    reload();
  }

  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "server")} title={t("App.users")} />
      <ServerWarnings />
      {message && <p role="status">{message}</p>}
      {data ? (
        <ul className="flex flex-col gap-3">
          {data.users.map((user) => (
            <UserItem key={user.id} onChanged={refresh} recoveryCodeRequired={data.recoveryCodeRequired} user={user} />
          ))}
        </ul>
      ) : (
        <LoadingState error={error} reload={reload} />
      )}
      <h2 className="heading text-xl">{t("Users.add")}</h2>
      <p>{t("Users.addHelp")}</p>
      <ApiForm
        onDone={(input) => refresh(t("Users.added", { name: String(input.loginName) }))}
        request={["POST", "/users"]}
        submitLabel={t("Users.add")}
      >
        <NewLoginNameField />
        <NewPasswordField label={t("Users.initialPassword")} name="password" />
      </ApiForm>
    </>
  );
}
