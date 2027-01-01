import { LOCALES, type Locale } from "../domain/locale.ts";

/** 最後に使った言語を端末に残す Cookie の名前。ログインの前の画面でも、同じ言語を使うためにある。 */
export const LOCALE_COOKIE = "medoteh_locale";

/**
 * Cookie の値を読む。
 * @param value Cookie の値。利用者が書き換えられ、ファイル名にも使うので、用意した言語のほかは使わない
 */
export const parseLocale = (value: string | undefined): Locale =>
  LOCALES.find((locale) => locale === value) ?? LOCALES[0];
