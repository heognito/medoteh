import { LicenseTextScreen } from "../../../../../features/licenses/license-screens.tsx";
import { titled } from "../../../../page-metadata.ts";

export const generateMetadata = titled("Licenses.title");

/** ライセンスの文を 1 件読む画面。 */
export default async function LicensePage({ params }: PageProps<"/account/licenses/[id]">) {
  return <LicenseTextScreen id={(await params).id} />;
}
