import type { Display } from "../../domain/display.ts";

/** タブとホーム画面のアイコンを決める見た目。 */
type IconDisplay = Pick<Display, "theme" | "appearance">;

/**
 * タブとホーム画面のアイコンの置き場所。画像は scripts/draw-icons.ts で作る。
 * どの見た目でも同じ ID の組を返すので、{@link showThemeIcons} は場所だけを書き換えればよい。
 */
function hrefsOf({ theme, appearance }: IconDisplay) {
  const tab = (device: "light" | "dark") => `/icons/${theme}-tab-${appearance === "system" ? device : appearance}.png`;
  return {
    "icon-light": tab("light"),
    "icon-dark": tab("dark"),
    "icon-apple": `/icons/${theme}-apple.png`,
    "icon-manifest": `/icons/${theme}.webmanifest`,
  };
}

/** テーマに合うアイコンを、最初の描画で伝える。React が head に移す。 */
export function ThemeIcons(display: IconDisplay) {
  const hrefs = hrefsOf(display);
  return (
    <>
      {(["light", "dark"] as const).map((device) => (
        <link
          href={hrefs[`icon-${device}`]}
          id={`icon-${device}`}
          key={device}
          media={`(prefers-color-scheme: ${device})`}
          rel="icon"
          sizes="32x32"
          type="image/png"
        />
      ))}
      <link href={hrefs["icon-apple"]} id="icon-apple" rel="apple-touch-icon" />
      <link href={hrefs["icon-manifest"]} id="icon-manifest" rel="manifest" />
    </>
  );
}

/** 画面を開いたままテーマを変えたときに、アイコンも替える。{@link ThemeIcons} は、最初の描画でしか働かない。 */
export function showThemeIcons(display: IconDisplay): void {
  for (const [id, href] of Object.entries(hrefsOf(display))) document.getElementById(id)?.setAttribute("href", href);
}
