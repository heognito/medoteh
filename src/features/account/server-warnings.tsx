"use client";

import { useTranslations } from "next-intl";
import { serverStatusSchema } from "../../contract/account.ts";
import { useResource } from "../api.ts";
import { NOTICE } from "../ui/styles.ts";

/** 証明書について、管理者が知っておくべきことを表示する。問題がなければ何も表示しない。 */
export function ServerWarnings() {
  const t = useTranslations("Server");
  const { data } = useResource("/server-status", serverStatusSchema);
  if (!data) return null;
  const messages = [
    ...(data.certificate === "self_signed" ? [t("selfSigned")] : []),
    ...(data.certificate === "none" ? [t("none")] : []),
    ...data.warnings.map((warning) => t(warning, { at: new Date(data.expiresAt ?? 0) })),
  ];
  return messages.length === 0 ? null : (
    <ul className={NOTICE}>
      {messages.map((message) => (
        <li key={message}>{message}</li>
      ))}
    </ul>
  );
}
