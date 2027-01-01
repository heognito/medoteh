/**
 * アプリのアイコンの画像を `public/icons/` に作る（ADR-0021）。`npm run icons` で動かし、できたものを git に入れる。
 *
 * ホーム画面とメールは SVG を使えないので、PNG が要る。画面と同じ形と色から作り、写し間違いを防ぐ。
 * Playwright のブラウザで描くので、イメージのビルドでは動かさない。
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { THEMES } from "../src/domain/display.ts";
import { APP_ICON, ICON_RADIUS, SMALL_APP_ICON } from "../src/features/ui/app-icon-shape.ts";

const ROOT = path.join(import.meta.dirname, "..");

/** 画像 1 つの描き方。 */
interface Variant {
  /** 一辺の px。 */
  readonly size: number;
  readonly mode: "light" | "dark";
  /** タブ用の、潰れにくい形にするか。 */
  readonly small?: boolean;
  /** 角まで塗るか。端末が自分の形に切り抜くものに使う。 */
  readonly square?: boolean;
  /** 地に対する、手帳の大きさ。 */
  readonly scale?: number;
}

/** テーマごとに作る画像。名前は `<テーマ>-<ここの名前>.png` になる。 */
const VARIANTS: Readonly<Record<string, Variant>> = {
  // 画素の細かい画面でもぼやけないように、見せる大きさの 2 倍で作る。
  "tab-light": { size: 32, mode: "light", small: true },
  "tab-dark": { size: 32, mode: "dark", small: true },
  "mail-light": { size: 64, mode: "light" },
  "mail-dark": { size: 64, mode: "dark" },
  apple: { size: 180, mode: "light", square: true },
  "home-192": { size: 192, mode: "light" },
  "home-512": { size: 512, mode: "light" },
  // 端末は、中央の直径 8 割の円の外を切り落とすことがある。手帳の角まで、その中に収める。
  "home-maskable": { size: 512, mode: "light", square: true, scale: 0.78 },
};

/** 画像 1 つの SVG を作る。色は、テーマの変数で付ける。 */
function svgOf({ size, small = false, square = false, scale = 1 }: Variant): string {
  const { left, right, letter, letterWidth } = small ? SMALL_APP_ICON : APP_ICON;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" style="display:block">
    <rect width="64" height="64" rx="${square ? 0 : ICON_RADIUS}" style="fill:var(--icon-ground)"/>
    <g transform="translate(32 32) scale(${scale}) translate(-32 -32)">
      <path d="${left}" style="fill:var(--icon-left)"/>
      <path d="${right}" style="fill:var(--icon-right)"/>
      <path d="${letter}" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="${letterWidth}" style="stroke:var(--icon-letter)"/>
    </g>
  </svg>`;
}

/**
 * すべての画像を描く。
 * @param page 描くのに使うページ。画素の密度は 1 にしておく
 * @returns ファイル名と PNG の組
 */
export async function drawIcons(page: Page): Promise<Map<string, Buffer>> {
  const css = readFileSync(path.join(ROOT, "src/app/themes.css"), "utf8");
  await page.setContent(`<!doctype html><style>${css} body{margin:0}</style><body></body>`);
  const images = new Map<string, Buffer>();
  for (const theme of THEMES) {
    for (const [name, variant] of Object.entries(VARIANTS)) {
      await page.evaluate(
        ({ svg, theme, mode }) => {
          Object.assign(document.documentElement.dataset, { theme, appearance: mode });
          document.body.innerHTML = svg;
        },
        { svg: svgOf(variant), theme, mode: variant.mode },
      );
      images.set(`${theme}-${name}.png`, await page.locator("svg").screenshot({ omitBackground: true }));
    }
  }
  return images;
}

/** ホーム画面のアイコンを端末に伝えるファイル。開き方は変えない。 */
const manifestOf = (theme: string) => ({
  name: "medoteh",
  start_url: "/",
  display: "browser",
  icons: [
    { src: `${theme}-home-192.png`, sizes: "192x192", type: "image/png" },
    { src: `${theme}-home-512.png`, sizes: "512x512", type: "image/png" },
    { src: `${theme}-home-maskable.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
});

if (import.meta.main) {
  const output = path.join(ROOT, "public/icons");
  const browser = await chromium.launch();
  const images = await drawIcons(await browser.newPage());
  await browser.close();
  // 使わなくなった画像を残さない。
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  for (const [name, image] of images) writeFileSync(path.join(output, name), image);
  for (const theme of THEMES) {
    writeFileSync(path.join(output, `${theme}.webmanifest`), `${JSON.stringify(manifestOf(theme), null, 2)}\n`);
  }
}
