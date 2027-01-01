import { LicenseScreen } from "../../../../features/licenses/license-screens.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Licenses.title");

/** このアプリと、一緒に配っているもののライセンスの一覧の画面。 */
export default function LicensesPage() {
  return <LicenseScreen />;
}
