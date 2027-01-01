"use client";

import { useFormatter, useTranslations } from "next-intl";
import { notificationSettingsSchema, type NotificationSettings } from "../../contract/notification.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ErrorMessage } from "../ui/controls.tsx";
import { NOTICE, PANEL } from "../ui/styles.ts";

/**
 * メールを送れる状態かと、最後に送った結果を見せ、テストメールを送らせる枠（R-33）。
 * @param props.onServerScreen メールサーバーを設定する画面に置くか。設定する場所の案内を、その画面に合わせる
 * @param props.onTested テストメールを送ろうとした後に、結果の入った新しい設定を受け取って呼ばれる
 */
export function SendingStatus({
  settings: { smtp, address, lastResult },
  onServerScreen = false,
  onTested,
}: {
  settings: NotificationSettings;
  onServerScreen?: boolean;
  onTested: (settings: NotificationSettings) => void;
}) {
  const t = useTranslations("Notifications");
  const format = useFormatter();
  const { pending, error, run } = useAction();
  const failure = pending ? null : (lastResult?.failure ?? null);
  const message = !smtp
    ? t(onServerScreen ? "noServerHere" : "noServer")
    : !address
      ? t("noAddress")
      : pending
        ? t("sending")
        : !lastResult
          ? t("notSent")
          : failure
            ? t("failed")
            : t("sent");
  return (
    <section aria-label={t("status")} className={smtp && failure ? NOTICE : PANEL}>
      <div className="flex flex-col gap-1" role="status">
        <p className="font-bold">{message}</p>
        {smtp && address && failure && <p>{t(`failures.${failure}`)}</p>}
      </div>
      {smtp && address && lastResult && !pending && (
        <p className="text-sm">
          {t("sentAt", {
            at: format.dateTime(new Date(lastResult.at), { dateStyle: "medium", timeStyle: "short" }),
          })}
        </p>
      )}
      {smtp && address && (
        <Button
          disabled={pending}
          onClick={() =>
            run(async () =>
              onTested(notificationSettingsSchema.parse(await callApi("POST", "/account/notifications/test"))),
            )
          }
        >
          {t("test")}
        </Button>
      )}
      <ErrorMessage code={error} />
    </section>
  );
}
