import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ACCOUNT_ITEMS, ITEM_TITLES } from "../../../../../features/account/account-groups.ts";
import { AccountItemScreen } from "../../../../../features/account/account-settings.tsx";
import { titled } from "../../../../page-metadata.ts";

/** 項目の名前を、タブに出す。ない項目なら、アプリの名前だけになる。 */
export async function generateMetadata({ params }: PageProps<"/account/account/[item]">): Promise<Metadata> {
  const { item } = await params;
  const found = ACCOUNT_ITEMS.find((name) => name === item);
  return found ? titled(`Account.${ITEM_TITLES[found]}`)() : {};
}

/** 「アカウント」の分類の中の、項目 1 つの画面（R-53c）。 */
export default async function AccountItemPage({ params }: PageProps<"/account/account/[item]">) {
  const { item } = await params;
  const found = ACCOUNT_ITEMS.find((name) => name === item);
  return found ? <AccountItemScreen item={found} /> : notFound();
}
