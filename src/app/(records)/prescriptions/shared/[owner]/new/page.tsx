import { SharedPrescriptionForm } from "../../../../../../features/prescriptions/prescription-form.tsx";
import { titled } from "../../../../../page-metadata.ts";

export const generateMetadata = titled("Prescriptions.add");

/** ほかの人の手帳に、記録を登録する画面。 */
export default async function NewSharedPrescriptionPage({ params }: PageProps<"/prescriptions/shared/[owner]/new">) {
  return <SharedPrescriptionForm owner={Number((await params).owner)} />;
}
