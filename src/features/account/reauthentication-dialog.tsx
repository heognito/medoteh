"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { CurrentUser } from "../../contract/account.ts";
import { setReauthenticator, useAction } from "../api.ts";
import { Button, ErrorMessage, PasswordField } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { ApiForm } from "./login-forms.tsx";
import { canVerifyWithPasskey, verifyWithPasskey } from "./passkey.ts";

/**
 * 重要な操作の前に、パスワードかパスキーをもう一度求める画面（S-10）。
 * API が `reauthentication_required` を返したときに {@link callApi} が開き、済んだら元の操作を続ける。
 * @param props.user ログイン中の人。パスキーを使えるかを決める
 */
export function ReauthenticationDialog({ user }: { user: CurrentUser }) {
  const t = useTranslations("Account");
  const { pending, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const settle = useRef<((verified: boolean) => void) | undefined>(undefined);

  /** 待っている操作に結果を伝える。同じ操作には 1 回だけ伝える。 */
  function finish(verified: boolean) {
    settle.current?.(verified);
    settle.current = undefined;
    setOpen(false);
  }

  useEffect(() => {
    setReauthenticator(() => {
      // 前の操作がまだ待っていれば、やめたことにして新しい操作を優先する。
      settle.current?.(false);
      setOpen(true);
      return new Promise((resolve) => {
        settle.current = resolve;
      });
    });
    return () => {
      setReauthenticator(undefined);
      settle.current?.(false);
    };
  }, []);

  if (!open) return null;
  return (
    // 閉じたときも、待っている操作を終わらせる。
    <Dialog onClose={() => finish(false)} title={t("verifyTitle")}>
      {canVerifyWithPasskey(user) && (
        <>
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                await verifyWithPasskey();
                finish(true);
              })
            }
            primary
          >
            {t("passkeyVerify")}
          </Button>
          <ErrorMessage code={error} />
        </>
      )}
      <p>{t("verifyHelp")}</p>
      <ApiForm onDone={() => finish(true)} request={["PUT", "/session/verification"]} submitLabel={t("verify")}>
        <PasswordField autoComplete="current-password" label={t("password")} name="password" required />
      </ApiForm>
    </Dialog>
  );
}
