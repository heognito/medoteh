import type { Display } from "../../domain/display.ts";

// サーバーで描く画面からも使うので、"use client" を付けない。

/**
 * 設定の分類（ADR-0020）。並び順は、どちらの見せ方でも同じにする。画面の URL にも使う。
 * `server` は管理者だけに見せる。
 */
export const ACCOUNT_GROUPS = [
  "display",
  "time",
  "stock",
  "notifications",
  "sharing",
  "medicines",
  "experimental",
  "account",
  "server",
  "system",
] as const;
export type AccountGroup = (typeof ACCOUNT_GROUPS)[number];

/** 「アカウント」の分類の中の項目。並び順は、どちらの見せ方でも同じにする。画面の URL にも使う。 */
export const ACCOUNT_ITEMS = ["password", "totp", "passkeys", "recovery", "devices", "history", "delete"] as const;
export type AccountItem = (typeof ACCOUNT_ITEMS)[number];

/** 項目の名前の文言。`messages/` の `Account` にある。 */
export const ITEM_TITLES = {
  password: "changePassword",
  totp: "totp",
  passkeys: "passkeys",
  recovery: "recovery",
  devices: "devices",
  history: "history",
  delete: "delete",
} as const satisfies Record<AccountItem, string>;

/**
 * 設定の画面から「戻る」で開く画面。
 * @param layout 利用者が選んだ見せ方。1 つの画面に並べているときは、分類の画面を通らない
 * @param group その設定が入っている分類
 */
export const accountParent = (layout: Display["accountLayout"], group: AccountGroup) =>
  layout === "grouped" ? `/account/${group}` : "/account";
