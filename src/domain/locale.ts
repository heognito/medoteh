/**
 * 画面に使える言語。先頭のものを、選んでいない人に使う（ADR-0002）。
 * 足すときは `messages/` に同じ名前のファイルを置く。
 */
export const LOCALES = ["ja"] as const;

/** {@link LOCALES} の型。 */
export type Locale = (typeof LOCALES)[number];
