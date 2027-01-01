"use client";

import { useTranslations } from "next-intl";
import { LOCALES, type Locale } from "../../domain/locale.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage, SelectField } from "../ui/controls.tsx";

/** 言語の名前を、その言語で返す。例: 日本語。今の言語を読めない人も選べるようにする。 */
const nameOf = (locale: Locale) => new Intl.DisplayNames(locale, { type: "language" }).of(locale) ?? locale;

/** 画面の言語を選ぶ部品。選ぶとすぐに変わり、アカウントに保存する。 */
function LocaleField() {
  const t = useTranslations("Locale");
  const { user, reload } = useSession();
  const { pending, error, run } = useAction();
  return (
    <>
      <SelectField
        disabled={pending}
        label={t("title")}
        onChange={(event) =>
          run(async () => {
            await callApi("PUT", "/account/locale", { locale: event.target.value });
            reload();
          })
        }
        value={user.locale}
      >
        {LOCALES.map((locale) => (
          <option key={locale} value={locale}>
            {nameOf(locale)}
          </option>
        ))}
      </SelectField>
      <ErrorMessage code={error} />
    </>
  );
}

/**
 * 言語の設定。選べる言語が 1 つの間は、配布する版では見せない。
 * 画面の設計を確かめられるように、開発用の起動（`npm run dev`）では見せる（ADR-0002）。
 */
export function LocaleSettings() {
  const visible = LOCALES.length > 1 || process.env.NODE_ENV === "development";
  return visible && <LocaleField />;
}
