/**
 * テーマで使う書体を npm のパッケージから `public/fonts/` に写す。
 *
 * 外部のサーバーから読み込むと、CSP（S-03）を緩めることになり、使っていることも外に伝わる。
 * 日本語の書体は大きいので、テーマごとに CSS を分け、使うテーマの分だけを読み込ませる。
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Display } from "../src/domain/display.ts";

/** テーマごとの、書体のパッケージと太さ。`src/app/themes.css` で使う太さと合わせる。 */
const FONTS: Record<Display["theme"], Record<string, readonly number[]>> = {
  asayake: { "zen-maru-gothic": [500, 700, 900] },
  sumiiro: { "ibm-plex-sans-jp": [500, 700] },
  hidamari: { "zen-kaku-gothic-new": [500, 700], "kaisei-decol": [700] },
  kompeito: { "m-plus-rounded-1c": [500, 700], "mochiy-pop-one": [400] },
};

/** 印刷する薬手帳の表紙に使う、手書きの書体（ADR-0012）。印刷の画面だけで読み込むので、CSS をテーマの書体と分ける。 */
const COVER_FONTS: Record<Display["theme"], string> = {
  asayake: "yusei-magic",
  sumiiro: "zen-kurenaido",
  hidamari: "yomogi",
  kompeito: "hachi-maru-pop",
};

const root = path.join(import.meta.dirname, "..");
const output = path.join(root, "public/fonts");
// 使わなくなった書体を残さない。
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });

/** CSS のファイル名と、それで使う書体の組。 */
const sheets = [
  ...Object.entries(FONTS),
  ...Object.entries(COVER_FONTS).map(([theme, family]) => [`cover-${theme}`, { [family]: [400] }] as const),
];
for (const [name, families] of sheets) {
  const styles = Object.entries(families).flatMap(([family, weights]) => {
    const source = path.join(root, "node_modules/@fontsource", family);
    // SIL Open Font License は、書体と一緒にライセンスの文を配ることを求めている。
    copyFileSync(path.join(source, "LICENSE"), path.join(output, `${family}.LICENSE.txt`));
    return weights.map((weight) => {
      const css = readFileSync(path.join(source, `${weight}.css`), "utf8");
      // 対応するブラウザーはすべて woff2 を読めるので、古い形式の woff は配らない。
      return css.replace(/src: url\(\.\/files\/([\w-]+\.woff2)\) format\('woff2'\).*;/g, (_, file: string) => {
        copyFileSync(path.join(source, "files", file), path.join(output, file));
        return `src: url(${file}) format("woff2");`;
      });
    });
  });
  const css = styles.join("\n");
  if (css.includes("./files/")) throw new Error(`${name} の書体の CSS を書き換えられない`);
  writeFileSync(path.join(output, `${name}.css`), css);
}
