import type { Display } from "../../domain/display.ts";
import type { Locale } from "../../domain/locale.ts";
import { MAIL_COLORS, type MailColors } from "./colors.ts";
import { ICON_ID } from "./icon.ts";

/** メールの 1 項目。薬 1 つか、操作 1 つを表す。 */
export interface MailItem {
  readonly title: string;
  /** 右に大きく出す値（量や残量）。 */
  readonly value?: string;
  /** 下に小さく添える説明。 */
  readonly note?: string;
}

/** HTML のメールの内容。どれもただの文字で渡す。 */
export interface MailContent {
  readonly locale: Locale;
  /** 受け取る人が選んだテーマと明るさ。 */
  readonly theme: Display["theme"];
  readonly appearance: Display["appearance"];
  /** 上の帯に出す、アプリの名前。 */
  readonly brand: string;
  readonly heading: string;
  /** 項目の前に置く段落。 */
  readonly intro: readonly string[];
  readonly items?: readonly MailItem[];
  /** 項目の後に置く、次にすること。 */
  readonly advice?: string;
  readonly footer: string;
}

/** 色を付ける場所ごとの、クラスの名前と、色の指定。 */
const PAINTS = {
  page: ({ page }) => `background-color:${page}`,
  card: ({ ground, ink, line }) => `background-color:${ground};color:${ink};border-color:${line}`,
  bar: ({ bar, onBar, stripe }) => `background-color:${bar};color:${onBar};border-color:${stripe}`,
  sub: ({ sub }) => `color:${sub}`,
  line: ({ line }) => `border-color:${line}`,
  strong: ({ ink }) => `border-color:${ink}`,
  advice: ({ extra, onExtra, line }) => `background-color:${extra};color:${onExtra};border-color:${line}`,
} as const satisfies Record<string, (colors: MailColors) => string>;

/** 場所の色とほかの見た目を、属性にする関数。 */
type Paint = (place: keyof typeof PAINTS, style?: string) => string;

/**
 * 色を `style` 属性で付ける関数を作る。クラスは、{@link darkRules} が暗い色に替えるために使う。
 * 枠線の色は、太さより後に書かないと消えるので、色を最後に置く。
 */
const painter =
  (colors: MailColors): Paint =>
  (place, style = "") =>
    `class="${place}" style="${style}${style && ";"}${PAINTS[place](colors)}"`;

/** 端末が暗い表示のときに、色を替える指定。読めないメールソフトでは、明るい色のままになる。 */
const darkRules = (colors: MailColors): string =>
  `<style>@media (prefers-color-scheme:dark){${Object.entries(PAINTS)
    .map(([place, rule]) => `.${place}{${rule(colors).replaceAll(";", "!important;")}!important}`)
    .join("")}}</style>`;

/** 端末にある書体だけを使う。外から読み込むと、開いたことが配布元に伝わる。 */
const FONT = "font-family:'Hiragino Sans','Noto Sans JP','Yu Gothic UI',Meiryo,sans-serif";

/** HTML に入れる値を、ただの文字にする（S-32）。属性の中でも使えるように、引用符も変える。 */
const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (letter) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[letter]!,
  );

/** 段落を作る。 */
const paragraph = (text: string, style: string): string => `<p style="margin:0;${style}">${escapeHtml(text)}</p>`;

/** 項目 1 つを、表の 1 行にする。 */
function itemRow({ title, value, note }: MailItem, index: number, paint: Paint): string {
  const cell = `${index > 0 ? "border-top:1px solid;" : ""}padding:14px 0;vertical-align:top`;
  return [
    `<tr><td${value ? "" : ' colspan="2"'} ${paint("line", `${cell};word-break:break-word`)}>`,
    paragraph(title, "font-size:17px;font-weight:bold;line-height:1.5"),
    note ? `<p ${paint("sub", "margin:0;padding-top:4px;font-size:14px;line-height:1.6")}>${escapeHtml(note)}</p>` : "",
    "</td>",
    value
      ? `<td align="right" ${paint("line", `${cell};padding-left:16px;font-size:17px;font-weight:bold;line-height:1.5;white-space:nowrap`)}>${escapeHtml(value)}</td>`
      : "",
    "</tr>",
  ].join("");
}

/** 並べるためだけの表の、共通の属性。読み上げで表として読ませない。 */
const TABLE = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';

/**
 * メールの HTML を作る。色は、受け取る人のテーマに合わせる。
 *
 * 古いメールソフトでも崩れないように、表で並べ、見た目は `style` 属性に書く。
 * リンクと外のファイルを入れない。開いたことを誰にも伝えず、偽のメールとも見分けやすくするためである（S-32）。
 * 画像は、メールの中に入れて送るアイコンだけとする（ADR-0021）。
 */
export function renderHtml(content: MailContent): string {
  const { locale, theme, appearance, brand, heading, intro, items = [], advice, footer } = content;
  const palette = MAIL_COLORS[theme];
  const paint = painter(palette[appearance === "dark" ? "dark" : "light"]);
  const body = [
    `<h1 style="margin:0;font-size:24px;line-height:1.4">${escapeHtml(heading)}</h1>`,
    ...intro.map((text) => paragraph(text, "padding-top:12px;font-size:16px;line-height:1.7")),
    items.length > 0
      ? `<table ${TABLE} ${paint("strong", "margin-top:16px;border-top:2px solid;border-bottom:2px solid")}>${items.map((item, index) => itemRow(item, index, paint)).join("")}</table>`
      : "",
    advice
      ? `<table ${TABLE} style="margin-top:20px"><tr><td ${paint("advice", "border:1px solid;border-radius:14px;padding:14px 16px")}>${paragraph(advice, "font-size:15px;line-height:1.7")}</td></tr></table>`
      : "",
  ].join("");
  const icon = `<img src="cid:${ICON_ID}" alt="" width="32" height="32" style="vertical-align:middle;margin-right:10px">`;
  return [
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta name="color-scheme" content="${appearance === "system" ? "light dark" : appearance}">`,
    `<title>${escapeHtml(heading)}</title>${appearance === "system" ? darkRules(palette.dark) : ""}</head>`,
    `<body ${paint("page", "margin:0;padding:0")}>`,
    `<table ${TABLE}><tr><td align="center" ${paint("page", "padding:24px 12px")}>`,
    // 角を丸めるには、枠線を重ねない表にする。
    `<table ${TABLE} ${paint("card", `max-width:520px;border:1px solid;border-collapse:separate;border-radius:20px;overflow:hidden;text-align:left;${FONT}`)}>`,
    // 隣に名前があるので、画像を出さない設定のときに見せる文字（alt）は空にする。
    `<tr><td ${paint("bar", "padding:16px 24px;border-bottom:4px solid;font-size:18px;font-weight:bold")}>${icon}${escapeHtml(brand)}</td></tr>`,
    `<tr><td style="padding:28px 24px">${body}</td></tr>`,
    `<tr><td ${paint("line", "padding:16px 24px 24px;border-top:1px solid")}><p ${paint("sub", "margin:0;font-size:12px;line-height:1.7")}>${escapeHtml(footer)}</p></td></tr>`,
    "</table></td></tr></table></body></html>",
  ].join("\n");
}
