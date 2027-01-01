import { PrescriptionForm } from "../../../../features/prescriptions/prescription-form.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Prescriptions.add");

/** 記録を登録する画面。 */
export default function NewPrescriptionPage() {
  return <PrescriptionForm />;
}
