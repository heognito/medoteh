import { UserManagement } from "../../../features/account/user-management.tsx";
import { titled } from "../../page-metadata.ts";

export const generateMetadata = titled("App.users");

/** 管理者がアカウントを管理する画面。 */
export default function UsersPage() {
  return <UserManagement />;
}
