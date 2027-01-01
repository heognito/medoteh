import { ReceivedSettings } from "../../../../features/sharing/received-settings.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Sharing.received");

/** 受けた共有の画面。 */
export default function HandbooksPage() {
  return <ReceivedSettings />;
}
