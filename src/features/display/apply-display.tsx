"use client";

import { useEffect } from "react";
import type { Display } from "../../domain/display.ts";
import { rememberOnDevice } from "../ui/device-cookie.ts";
import { DISPLAY_COOKIE, formatDisplay } from "./display-cookie.ts";
import { ThemeFonts } from "./theme-fonts.tsx";
import { showThemeIcons } from "./theme-icons.tsx";

/** アカウントに保存した見た目を画面全体に当て、次に開くときのために端末にも残す。 */
export function ApplyDisplay({ display: { theme, appearance } }: { display: Display }) {
  useEffect(() => {
    const { dataset } = document.documentElement;
    dataset.theme = theme;
    dataset.appearance = appearance;
    showThemeIcons({ theme, appearance });
    rememberOnDevice(DISPLAY_COOKIE, formatDisplay({ theme, appearance }));
  }, [theme, appearance]);
  return <ThemeFonts theme={theme} />;
}
