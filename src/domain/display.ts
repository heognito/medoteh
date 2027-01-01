/** 画面のテーマ（ADR-0020）。先頭のものを、選んでいない人に使う。色や書体は `src/app/themes.css` で決める。 */
export const THEMES = ["asayake", "sumiiro", "hidamari", "kompeito"] as const;

/** 画面の明るさ。`system` は、端末の設定に合わせる。 */
export const APPEARANCES = ["system", "light", "dark"] as const;

/**
 * 「アカウント」の設定の見せ方（R-53c）。先頭のものを、選んでいない人に使う。
 * `grouped` は、分類の一覧から 1 つずつ開く。`single` は、すべての分類を 1 つの画面に並べる。
 */
export const ACCOUNT_LAYOUTS = ["grouped", "single"] as const;

/**
 * 「今日」の回の並び順（R-19a）。先頭のものを、選んでいない人に使う。
 * `pending_first` は、まだの回を上に、飲んだ回を下に並べる。`time` は、時刻の順に並べる。
 */
export const TODAY_ORDERS = ["pending_first", "time"] as const;

/** 見た目の設定。 */
export interface Display {
  readonly theme: (typeof THEMES)[number];
  readonly appearance: (typeof APPEARANCES)[number];
  readonly accountLayout: (typeof ACCOUNT_LAYOUTS)[number];
}
