import { ShareSettings } from "../../../../features/sharing/share-settings.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Sharing.given");

/** 自分の記録を、誰に見せるかを決める画面。 */
export default function SharesPage() {
  return <ShareSettings />;
}
