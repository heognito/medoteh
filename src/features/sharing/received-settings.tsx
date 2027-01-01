"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { notificationSettingsSchema } from "../../contract/notification.ts";
import { handbookListSchema, type Handbook } from "../../contract/share.ts";
import { accountParent } from "../account/account-groups.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction, useResource } from "../api.ts";
import { Button, CheckField, DangerButton, ErrorMessage, LoadingState, TextField } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { NOTICE, PANEL, SUMMARY, TEXT_LINK } from "../ui/styles.ts";
import { ownerName } from "./handbooks.tsx";
import { MailStops } from "./mail-stops.tsx";
import { MailSwitches } from "./mail-switches.tsx";

/** 持ち主の表示名を決めるフォーム（R-49）。空で保存すると、ログイン名に戻す。 */
function NameForm({ handbook: { id, name, loginName }, onDone }: { handbook: Handbook; onDone: () => void }) {
  const t = useTranslations("Sharing");
  const { pending, error, run } = useAction();
  const [entered, setEntered] = useState(name ?? "");
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await callApi("PUT", `/handbooks/${id}`, { name: entered.trim() || null });
          onDone();
        });
      }}
    >
      <TextField
        label={t("name")}
        maxLength={50}
        onChange={(event) => setEntered(event.target.value)}
        placeholder={loginName}
        value={entered}
      />
      <p className="text-sm text-sub">{t("nameHelp", { loginName })}</p>
      <ErrorMessage code={error} />
      <Button disabled={pending} primary type="submit">
        {t("save")}
      </Button>
    </form>
  );
}

/**
 * 薬の知らせを ON にしていても、自分のメールの設定が足りずに届かないことを伝える。
 * 共有の側だけを ON にして、届くと思い込まないようにするためである。
 */
function MailNotReady() {
  const t = useTranslations("Sharing");
  const { accountLayout } = useSession().user.display;
  const { data } = useResource("/account/notifications", notificationSettingsSchema);
  if (!data || (data.enabled && data.address !== null && data.smtp !== null)) return null;
  return (
    <div className={NOTICE}>
      <p>{t("mailNotReady")}</p>
      <Link className={TEXT_LINK} href={accountParent(accountLayout, "notifications")}>
        {t("openNotifications")}
      </Link>
    </div>
  );
}

/** 受けた共有 1 人分。外すボタンは、誤って押さないよう、確認の欄に印を付けるまで押せない。 */
function ReceivedItem({
  handbook,
  onRename,
  onChanged,
}: {
  handbook: Handbook;
  onRename: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("Sharing");
  const { pending, error, run } = useAction();
  const [confirmed, setConfirmed] = useState(false);
  const name = ownerName(handbook);
  return (
    <li className={PANEL}>
      <div>
        <h2 className="text-lg font-bold break-words">{t("of", { name })}</h2>
        {handbook.name !== null && (
          <p className="text-sm break-words text-sub">{t("loginNameOf", { loginName: handbook.loginName })}</p>
        )}
      </div>
      <Button aria-label={t("renameNamed", { name })} onClick={onRename}>
        {t("rename")}
      </Button>
      <MailSwitches handbook={handbook} onChanged={onChanged} />
      <details>
        <summary className={SUMMARY}>{t("leave")}</summary>
        <div className="flex flex-col gap-2">
          <p className="text-sm">{t("leaveHelp")}</p>
          <CheckField
            checked={confirmed}
            label={t("leaveConfirm")}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <ErrorMessage code={error} />
          <DangerButton
            aria-label={t("leaveNamed", { name })}
            disabled={pending || !confirmed}
            onClick={() =>
              run(async () => {
                await callApi("DELETE", `/handbooks/${handbook.id}`);
                onChanged();
              })
            }
          >
            {t("leave")}
          </DangerButton>
        </div>
      </details>
    </li>
  );
}

/** 受けた共有の画面。持ち主の表示名と、薬の知らせを受け取るかを決め、要らない共有を外す。 */
export function ReceivedSettings() {
  const t = useTranslations("Sharing");
  const { accountLayout } = useSession().user.display;
  const { data, error, reload } = useResource("/handbooks", handbookListSchema);
  const [renaming, setRenaming] = useState<Handbook>();
  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "sharing")} title={t("received")} />
      <p>{t("receivedHelp")}</p>
      <MailStops onChanged={reload} stops={data?.mailStops ?? []} />
      {data?.handbooks.some(({ mails }) => mails.some(({ enabled }) => enabled)) && <MailNotReady />}
      {(!data || error) && <LoadingState error={error} reload={reload} />}
      {data?.handbooks.length === 0 && <p>{t("receivedEmpty")}</p>}
      <ul className="flex flex-col gap-3">
        {data?.handbooks.map((handbook) => (
          <ReceivedItem
            handbook={handbook}
            key={handbook.id}
            onChanged={reload}
            onRename={() => setRenaming(handbook)}
          />
        ))}
      </ul>
      {renaming && (
        <Dialog onClose={() => setRenaming(undefined)} title={t("renameNamed", { name: ownerName(renaming) })}>
          <NameForm
            handbook={renaming}
            onDone={() => {
              setRenaming(undefined);
              reload();
            }}
          />
        </Dialog>
      )}
    </>
  );
}
