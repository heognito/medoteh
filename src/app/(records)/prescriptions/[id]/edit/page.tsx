import { PrescriptionEditor } from "../../../../../features/prescriptions/prescription-form.tsx";
import { titled } from "../../../../page-metadata.ts";

export const generateMetadata = titled("Prescriptions.editTitle");

/** 記録を修正する画面。 */
export default async function EditPrescriptionPage({ params }: PageProps<"/prescriptions/[id]/edit">) {
  return <PrescriptionEditor id={(await params).id} />;
}
