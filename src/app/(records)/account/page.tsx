import { AccountSettings } from "../../../features/account/account-settings.tsx";
import { titled } from "../../page-metadata.ts";

export const generateMetadata = titled("App.account");

/** 自分のアカウントの画面。 */
export default function AccountPage() {
  return <AccountSettings />;
}
