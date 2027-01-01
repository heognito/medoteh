import { PrescriptionList } from "../../../../../features/prescriptions/prescription-list.tsx";
import { titled } from "../../../../page-metadata.ts";

export const generateMetadata = titled("App.records");

/** ほかの人から共有された記録の一覧の画面。 */
export default async function SharedRecordsPage({ params }: PageProps<"/prescriptions/shared/[owner]">) {
  return <PrescriptionList owner={Number((await params).owner)} />;
}
