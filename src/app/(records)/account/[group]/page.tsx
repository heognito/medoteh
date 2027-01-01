import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ACCOUNT_GROUPS } from "../../../../features/account/account-groups.ts";
import { AccountGroupScreen } from "../../../../features/account/account-settings.tsx";
import { titled } from "../../../page-metadata.ts";

/** 分類の名前を、タブに出す。ない分類なら、アプリの名前だけになる。 */
export async function generateMetadata({ params }: PageProps<"/account/[group]">): Promise<Metadata> {
  const { group } = await params;
  const found = ACCOUNT_GROUPS.find((name) => name === group);
  return found ? titled(`Account.groups.${found}`)() : {};
}

/** 設定の分類 1 つの画面（R-53c）。 */
export default async function AccountGroupPage({ params }: PageProps<"/account/[group]">) {
  const { group } = await params;
  const found = ACCOUNT_GROUPS.find((name) => name === group);
  return found ? <AccountGroupScreen group={found} /> : notFound();
}
