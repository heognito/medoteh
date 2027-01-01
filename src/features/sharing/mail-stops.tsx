"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { MailStop } from "../../contract/share.ts";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage } from "../ui/controls.tsx";
import { ANSWER, NOTICE } from "../ui/styles.ts";

/** 止まった知らせ 1 件。「確認しました」を押すまで残す。 */
function MailStopItem({ stop: { id, name, stoppedAt }, onChanged }: { stop: MailStop; onChanged: () => void }) {
  const t = useTranslations("Sharing");
  const format = useFormatter();
  const { pending, error, run } = useAction();
  return (
    <li className="flex min-w-0 flex-col gap-2 border-t border-current pt-2">
      <p className="font-bold break-words">{t("of", { name })}</p>
      <p className="text-sm">
        {t("stoppedAt", { at: format.dateTime(new Date(stoppedAt), { dateStyle: "medium", timeStyle: "short" }) })}
      </p>
      <ErrorMessage code={error} />
      <button
        aria-label={t("dismissStopNamed", { name })}
        className={ANSWER}
        disabled={pending}
        onClick={() =>
          void run(async () => {
            await callApi("DELETE", `/mail-stops/${id}`);
            onChanged();
          })
        }
        type="button"
      >
        {t("dismissStop")}
      </button>
    </li>
  );
}

/**
 * 受けていた薬の知らせが止まったことを伝える枠（ADR-0019）。なければ何も出さない。
 * メールが来ないことには気づきにくいので、よく開く「今日」と「記録」にも出す。
 * @param props.onChanged 確かめたことを保存した後に呼ばれる
 */
export function MailStops({ stops, onChanged }: { stops: readonly MailStop[]; onChanged: () => void }) {
  const t = useTranslations("Sharing");
  if (stops.length === 0) return null;
  return (
    <section aria-label={t("stopped")} className={NOTICE}>
      <h2 className="heading text-xl">{t("stopped")}</h2>
      <p>{t("stoppedHelp")}</p>
      <ul className="flex flex-col gap-3">
        {stops.map((stop) => (
          <MailStopItem key={stop.id} onChanged={onChanged} stop={stop} />
        ))}
      </ul>
    </section>
  );
}
