import type { Display } from "../../domain/display.ts";

/** 印刷する薬手帳の表紙の、手書きの書体を読み込む。 */
export function CoverFonts({ theme }: Pick<Display, "theme">) {
  return <link href={`/fonts/cover-${theme}.css`} precedence="fonts" rel="stylesheet" />;
}

/** テーマの書体を読み込む。ファイルは scripts/copy-fonts.ts が用意する。 */
export function ThemeFonts({ theme }: Pick<Display, "theme">) {
  // precedence を付けると、React が head に移し、同じものを 2 度読み込まない。
  return <link href={`/fonts/${theme}.css`} precedence="fonts" rel="stylesheet" />;
}
