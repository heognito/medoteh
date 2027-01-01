import type { Display } from "../../domain/display.ts";

/** メールに使う色。 */
export interface MailColors {
  /** 枠の外の地。 */
  readonly page: string;
  readonly ground: string;
  readonly ink: string;
  readonly sub: string;
  readonly line: string;
  /** アプリの名前を出す帯の地と文字、下の線。 */
  readonly bar: string;
  readonly onBar: string;
  readonly stripe: string;
  /** 次にすることを書く枠の地と文字。 */
  readonly extra: string;
  readonly onExtra: string;
}

/**
 * テーマごとの、明るいときと暗いときの色。`src/app/themes.css` の値を写したもの。
 * メールソフトの多くが CSS の変数と `light-dark()` を読めないので、ここに値で持つ。
 * 写し忘れは、`tests/python/tests/test_mail_colors.py` が見つける。
 */
export const MAIL_COLORS: Readonly<Record<Display["theme"], Readonly<Record<"light" | "dark", MailColors>>>> = {
  asayake: {
    light: {
      page: "#f0f1fa",
      ground: "#ffffff",
      ink: "#232a5c",
      sub: "#626780",
      line: "#d5d7e4",
      bar: "#ffd15c",
      onBar: "#232a5c",
      stripe: "#f58f6c",
      extra: "#c3c8f2",
      onExtra: "#232a5c",
    },
    dark: {
      page: "#1e2242",
      ground: "#13162c",
      ink: "#eceefe",
      sub: "#a9aeca",
      line: "#30355a",
      bar: "#483a10",
      onBar: "#ffdc85",
      stripe: "#65301f",
      extra: "#2f3668",
      onExtra: "#dfe2ff",
    },
  },
  sumiiro: {
    light: {
      page: "#ffffff",
      ground: "#ffffff",
      ink: "#0f1218",
      sub: "#565c68",
      line: "#d9dce2",
      bar: "#eceef2",
      onBar: "#0f1218",
      stripe: "#1f3fff",
      extra: "#ffffff",
      onExtra: "#0f1218",
    },
    dark: {
      page: "#171a20",
      ground: "#0d0f13",
      ink: "#f3f4f7",
      sub: "#a2a8b5",
      line: "#2d313a",
      bar: "#20242c",
      onBar: "#f3f4f7",
      stripe: "#3a55f5",
      extra: "#0d0f13",
      onExtra: "#f3f4f7",
    },
  },
  hidamari: {
    light: {
      page: "#fffaf3",
      ground: "#fdf0e1",
      ink: "#3f2618",
      sub: "#75553f",
      line: "#e3c9ad",
      bar: "#fbc766",
      onBar: "#3f2618",
      stripe: "#f0a07a",
      extra: "#d5dfb2",
      onExtra: "#33391a",
    },
    dark: {
      page: "#33241b",
      ground: "#261a13",
      ink: "#fbeadb",
      sub: "#ccae96",
      line: "#4d382b",
      bar: "#6e4a14",
      onBar: "#fff1d9",
      stripe: "#7c3d23",
      extra: "#454d28",
      onExtra: "#eff4d8",
    },
  },
  kompeito: {
    light: {
      page: "#ffffff",
      ground: "#ffeaf2",
      ink: "#52203f",
      sub: "#80506c",
      line: "#f3bfd4",
      bar: "#fff3b0",
      onBar: "#52203f",
      stripe: "#d9c8ff",
      extra: "#bdf0df",
      onExtra: "#17473a",
    },
    dark: {
      page: "#3a2340",
      ground: "#2c1830",
      ink: "#ffe9f3",
      sub: "#d9afc8",
      line: "#573459",
      bar: "#6b5320",
      onBar: "#fff6cf",
      stripe: "#523c86",
      extra: "#1f5a4b",
      onExtra: "#dcfff4",
    },
  },
};
