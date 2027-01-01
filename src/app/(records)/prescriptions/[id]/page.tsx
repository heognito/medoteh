import { PrescriptionDetail } from "../../../../features/prescriptions/prescription-detail.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("App.records");

/** 記録 1 件の画面。 */
export default async function PrescriptionPage({ params }: PageProps<"/prescriptions/[id]">) {
  return <PrescriptionDetail id={(await params).id} />;
}
