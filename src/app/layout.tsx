import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { DISPLAY_COOKIE, parseDisplay } from "../features/display/display-cookie.ts";
import { ThemeFonts } from "../features/display/theme-fonts.tsx";
import { ThemeIcons } from "../features/display/theme-icons.tsx";
import "./globals.css";

/** 文言ファイルから、ページの題名と説明を作る。画面ごとの名前は `titled` で決め、後ろにアプリの名前を付ける。 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("App");
  const app = t("title");
  return { title: { default: app, template: `%s - ${app}` }, description: t("description") };
}

/**
 * すべての画面に共通の枠。スマホの幅を基準にし、広い画面では中央に寄せる（R-52）。
 * 入力欄が横に伸びすぎないように幅を抑え、`data-columns` を使う画面だけを広くする。
 * @param props.children 各画面の内容
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  // Cookie を読むと、画面は要求ごとに描画される。CSP の nonce も要求ごとに変わるので、
  // ビルド時に作った画面は使い回せない（src/proxy.ts）。
  const { theme, appearance } = parseDisplay((await cookies()).get(DISPLAY_COOKIE)?.value);
  return (
    <html data-appearance={appearance} data-theme={theme} lang={await getLocale()}>
      <body className="bg-ground font-body font-medium text-ink antialiased side:has-[nav]:pl-(--rail)">
        <ThemeFonts theme={theme} />
        <ThemeIcons appearance={appearance} theme={theme} />
        <NextIntlClientProvider>
          <main className="mx-auto flex min-h-dvh max-w-xl flex-col gap-6 p-4 has-data-columns:max-w-5xl">
            {children}
          </main>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
