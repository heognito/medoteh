"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect } from "react";
import type { Locale } from "../../domain/locale.ts";
import { LOCALE_COOKIE } from "../../i18n/locale-cookie.ts";
import { rememberOnDevice } from "../ui/device-cookie.ts";

/** アカウントに保存した言語を端末に残し、今の画面と違えば、その言語で描画し直す。 */
export function ApplyLocale({ locale }: { locale: Locale }) {
  const current = useLocale();
  const router = useRouter();
  useEffect(() => {
    rememberOnDevice(LOCALE_COOKIE, locale);
    // Cookie を受け付けない端末で繰り返さないよう、アカウントの言語が変わったときだけ描画し直す。
    if (current !== locale) router.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);
  return null;
}
