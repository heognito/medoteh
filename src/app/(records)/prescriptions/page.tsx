import { PrescriptionList } from "../../../features/prescriptions/prescription-list.tsx";
import { titled } from "../../page-metadata.ts";

export const generateMetadata = titled("App.records");

/** 記録の一覧の画面。 */
export default function PrescriptionsPage() {
  return <PrescriptionList />;
}
