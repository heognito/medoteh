"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { aiSettingsSchema, type AiSettings as Settings } from "../../contract/ai.ts";
import { accountParent } from "../account/account-groups.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction, useResource } from "../api.ts";
import { DangerButton, ErrorMessage, LoadingState, SwitchField } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { NOTICE, PANEL } from "../ui/styles.ts";
import { ConnectionForm } from "./connection-form.tsx";
import { checkConnection } from "./relay.ts";

/** 接続チェックの結果と、やり直すボタン（R-28b）。 */
function CheckResult({ settings, checking, onCheck }: { settings: Settings; checking: boolean; onCheck: () => void }) {
  const t = useTranslations("Ai");
  const format = useFormatter();
  const { connection, check } = settings;
  const failure = checking ? null : (check?.failure ?? null);
  const message = !connection
    ? t("notSet")
    : checking
      ? t("checking")
      : !check
        ? t("notChecked")
        : failure
          ? t("failed")
          : t("passed");
  return (
    <section aria-label={t("status")} className={failure ? NOTICE : PANEL}>
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1" role="status">
          <p className="font-bold">{message}</p>
          {failure && <p>{t(`failures.${failure}`)}</p>}
        </div>
        {connection && (
          <button
            aria-label={t("checkAgain")}
            className="flex size-12 shrink-0 items-center justify-center disabled:opacity-50"
            disabled={checking}
            onClick={onCheck}
            type="button"
          >
            <Icon name="refresh" />
          </button>
        )}
      </div>
      {connection && !checking && check && (
        <p className="text-sm">
          {t("checkedAt", {
            at: format.dateTime(new Date(check.at), { dateStyle: "medium", timeStyle: "short" }),
          })}
        </p>
      )}
    </section>
  );
}

/** 用法の AI 自動判別の設定の画面（R-28）。 */
export function AiSettings() {
  const t = useTranslations("Ai");
  const { accountLayout } = useSession().user.display;
  const { data, error: loadError, reload } = useResource("/account/ai", aiSettingsSchema);
  /** 接続チェックの後の設定。読み直すまでの間は、こちらを見せる。 */
  const [checked, setChecked] = useState<Settings>();
  const action = useAction();
  const checking = useAction();
  const settings = checked ?? data;

  const check = () => checking.run(async () => setChecked(await checkConnection()));
  /** 設定を変えた後に、保存された内容を読み直す。 */
  const refresh = () => {
    setChecked(undefined);
    reload();
  };

  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "experimental")} title={t("title")} />
      <p>{t("help")}</p>
      {!settings ? (
        <LoadingState error={loadError} reload={reload} />
      ) : (
        <>
          <SwitchField
            checked={settings.enabled}
            disabled={action.pending}
            label={t("enabled")}
            onChange={(event) => {
              const enabled = event.target.checked;
              void action.run(async () => {
                await callApi("PUT", "/account/ai", { enabled });
                refresh();
              });
            }}
          />
          <ErrorMessage code={action.error} />
          <CheckResult checking={checking.pending} onCheck={() => void check()} settings={settings} />
          <ErrorMessage code={checking.error} />
          <section aria-labelledby="ai-sent" className="flex flex-col gap-2">
            <h2 className="text-lg font-bold" id="ai-sent">
              {t("sentTitle")}
            </h2>
            <p>{t("sent")}</p>
            <p>{t("notSent")}</p>
            <p>{t(`access.${settings.access}`)}</p>
            <p>{t("retention")}</p>
          </section>
          <h2 className="text-lg font-bold">{t("connection")}</h2>
          <ConnectionForm
            // 消したときは、入力も初めの状態に戻す。
            key={settings.connection ? "saved" : "new"}
            onSaved={() => void check()}
            settings={settings}
          />
          {settings.connection && (
            <DangerButton
              disabled={action.pending || checking.pending}
              onClick={() =>
                action.run(async () => {
                  await callApi("DELETE", "/account/ai/connection");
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
