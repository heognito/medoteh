"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { Handbook } from "../../contract/share.ts";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage, SwitchField } from "../ui/controls.tsx";
import { ownerName } from "./handbooks.tsx";

/**
 * 受けた共有ごとに、薬の知らせを切り替えるスイッチ（R-35c）。持ち主が許していなければ ON にできない。
 * @param props.onChanged 保存した後に呼ばれる
 */
export function MailSwitches({ handbook, onChanged }: { handbook: Handbook; onChanged: () => void }) {
  const t = useTranslations("Sharing");
  const format = useFormatter();
  const { pending, error, run } = useAction();
  const name = ownerName(handbook);
  const { id: owner, mails } = handbook;
  return (
    <div className="flex flex-col gap-2">
      {mails.map(({ id, sharedAt, allowed, named, enabled }, index) => (
        <div key={id}>
          <SwitchField
            checked={enabled}
            disabled={pending || !allowed}
            label={
              // 同じ人から 1 つだけ受けていれば、どの共有かを書くまでもない。
              mails.length === 1
                ? t("receiveMail", { name })
                : t("receiveMailOf", {
                    name,
                    number: index + 1,
                    date: format.dateTime(new Date(sharedAt), { dateStyle: "medium" }),
                  })
            }
            onChange={(event) => {
              const input = { share: id, enabled: event.target.checked };
              void run(async () => {
                await callApi("PUT", `/handbooks/${owner}/mail`, input);
                onChanged();
              });
            }}
          />
          <p className="text-sm text-sub">{t(allowed ? (named ? "mailNamed" : "mailUnnamed") : "mailNotAllowed")}</p>
        </div>
      ))}
      <ErrorMessage code={error} />
    </div>
  );
}
