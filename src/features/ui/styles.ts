// 部品をまたいで使うクラスの組。サーバーで描く画面からも使うので、"use client" のファイルには置かない。

/** ボタンの形。色は {@link PRIMARY} か {@link SECONDARY} で付ける。 */
export const BUTTON = "flex min-h-12 items-center justify-center gap-2 rounded-button px-5 py-3 text-center font-bold";

/** 主要な操作の色。画面で最も主要な操作だけに使う。 */
export const PRIMARY = "bg-primary text-on-primary";

/** ほかの操作の色。 */
export const SECONDARY = "border-2 border-ink text-ink";

/** ボタンの見た目をしたリンクに付けるクラス。 */
export const PRIMARY_LINK = `${BUTTON} ${PRIMARY}`;

/** 文の中や一覧の下に置く、普通のリンクに付けるクラス。押しやすい高さにする。 */
export const TEXT_LINK = "inline-flex min-h-11 items-center gap-2 self-start font-bold underline underline-offset-4";

/** 文字を入れる欄と選択欄の形。文字を 16px より小さくすると、iPhone が画面を拡大する。 */
export const INPUT = "min-h-12 rounded-field border border-field-line bg-field px-3 py-2 text-base text-ink";

/** 押すと中身が開く行（`summary`）に付けるクラス。押しやすい高さにする。 */
export const SUMMARY = "min-h-12 py-3";

/** 1 つのまとまりを囲む枠に付けるクラス。 */
export const PANEL = "flex flex-col gap-3 rounded-panel border border-line p-4";

/**
 * 項目を、幅に入るだけの列に並べるクラス。
 * 画面全体の幅も広げるため、同じ要素に `data-columns` を付ける（src/app/layout.tsx）。
 */
export const COLUMNS = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] items-start gap-x-6 gap-y-3";

/** 注意してほしい知らせに付けるクラス。 */
export const NOTICE = "flex flex-col gap-3 rounded-panel bg-notice p-4 text-on-notice";

/**
 * 知らせの色の上に置くボタン。どのテーマでも読めるよう、枠も文字と同じ色にする。
 * 内側の余白は、いちばん狭い列でも「すべて飲まなかった」が 1 行に収まるように狭くする。
 */
export const ANSWER =
  "flex min-h-12 items-center justify-center rounded-button border-2 border-current px-1 py-3 text-center font-bold disabled:opacity-50";

/** {@link ANSWER} を、幅に入るだけ横に並べるクラス。 */
export const ANSWERS = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2";
