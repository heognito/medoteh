"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import type { z } from "zod";
import { passkeyListSchema, passkeyNameSchema } from "../../contract/passkey.ts";
import { callApi, useAction, useResource } from "../api.ts";
import { Button, ErrorMessage, LoadingState, TextField } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { NOTICE, PANEL } from "../ui/styles.ts";
import { passkeyObstacle, registerPasskey } from "./passkey.ts";
import { useSession } from "./session-gate.tsx";

type Passkey = z.infer<typeof passkeyListSchema>["passkeys"][number];

/** パスキーの名前を変える画面。 */
function RenameDialog({ passkey, onClose, onDone }: { passkey: Passkey; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("Account");
  const { pending, error, run } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      await callApi("PUT", `/account/passkeys/${passkey.id}`, input);
      onDone();
    });
  }

  return (
    <Dialog onClose={onClose} title={t("passkeyRename")}>
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <TextField
          autoComplete="off"
          defaultValue={passkey.name}
          label={t("passkeyName")}
          maxLength={passkeyNameSchema.shape.name.maxLength ?? undefined}
          name="name"
          required
        />
        <ErrorMessage code={error} />
        <Button disabled={pending} primary type="submit">
          {t("passkeySave")}
        </Button>
      </form>
    </Dialog>
  );
}

/** パスキーを登録し、見分け、消す部品（S-09）。 */
export function PasskeySettings() {
  const t = useTranslations("Account");
  const { user, reload: reloadSession } = useSession();
  const { data, error: loadError, reload } = useResource("/account/passkeys", passkeyListSchema);
  const { pending, error, run } = useAction();
  const [message, setMessage] = useState<string>();
  const [renamed, setRenamed] = useState<Passkey>();
  if (!data) return <LoadingState error={loadError} reload={reload} />;

  const obstacle = passkeyObstacle();
  /** 一覧を変え、結果を伝える。本人確認の画面がパスキーを使えるかも変わるので、ログインの状態も読み直す。 */
  const change = (action: () => Promise<unknown>, done: string) => {
    setMessage(undefined);
    void run(async () => {
      await action();
      setMessage(done);
      reload();
      reloadSession();
    });
  };
  return (
    <>
      <p>{t("passkeysHelp")}</p>
      {data.passkeys.length === 0 ? (
        <p>{t("passkeysNone")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.passkeys.map((passkey) => (
            <li className={PANEL} key={passkey.id}>
              <p className="font-bold break-words">{passkey.name}</p>
              <div className="text-sm">
                <p>{t("passkeyCreated", { at: new Date(passkey.createdAt) })}</p>
                <p>{passkey.lastUsedAt ? t("lastUsed", { at: new Date(passkey.lastUsedAt) }) : t("passkeyUnused")}</p>
                {passkey.domain !== data.domain && (
                  <p className="break-words">{t("passkeyElsewhere", { domain: passkey.domain })}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-3">
                <Button
                  aria-label={t("passkeyRenameNamed", { name: passkey.name })}
                  disabled={pending}
                  onClick={() => setRenamed(passkey)}
                >
                  {t("passkeyRename")}
                </Button>
                <Button
                  aria-label={t("passkeyRemoveNamed", { name: passkey.name })}
                  disabled={pending}
                  onClick={() =>
                    change(
                      () => callApi("DELETE", `/account/passkeys/${passkey.id}`),
                      t("passkeyRemoved", { name: passkey.name }),
                    )
                  }
                >
                  {t("passkeyRemove")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {data.passkeys.length > 0 && !user.totpEnabled && <p>{t("passkeysTotp")}</p>}
      {message && <p role="status">{message}</p>}
      <ErrorMessage code={error} />
      {obstacle ? (
        <p className={NOTICE}>{t(obstacle)}</p>
      ) : (
        <Button disabled={pending} onClick={() => change(registerPasskey, t("passkeyAdded"))}>
          {t("passkeyAdd")}
        </Button>
      )}
      {renamed && (
        <RenameDialog
          onClose={() => setRenamed(undefined)}
          onDone={() => {
            setRenamed(undefined);
            reload();
          }}
          passkey={renamed}
        />
      )}
    </>
  );
}
