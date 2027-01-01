import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

/**
 * ブラウザのタブと履歴に出す、画面の名前を作る。後ろに付けるアプリの名前は `layout.tsx` で決める。
 * 履歴は端末に残り、画面の共有でも見えるので、薬、病院、利用者の名前を入れない。
 * @param key `messages/` の文言のキー
 * @returns 画面の `generateMetadata` にする関数
 */
export const titled = (key: string) => async (): Promise<Metadata> => ({ title: (await getTranslations())(key) });
