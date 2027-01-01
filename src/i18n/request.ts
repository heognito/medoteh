import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";
import { LOCALE_COOKIE, parseLocale } from "./locale-cookie.ts";

/**
 * 文言の設定。言語は、アカウントの設定を写した Cookie で決める（ADR-0002）。
 */
export default getRequestConfig(async () => {
  const locale = parseLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  const { default: messages } = await import(`../../messages/${locale}.json`);
  return { locale, timeZone: "Asia/Tokyo", messages };
});
