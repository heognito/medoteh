import japanese from "../../messages/ja.json" with { type: "json" };
import type { Locale } from "../domain/locale.ts";

/** サーバーで使う、言語ごとの文言。言語を足してここに書き忘れると、型の検査で失敗する。 */
export const MESSAGES: Readonly<Record<Locale, typeof japanese>> = { ja: japanese };
