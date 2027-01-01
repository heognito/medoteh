import { CodeOriginalView } from "../../../../../features/codes/code-original.tsx";
import { titled } from "../../../../page-metadata.ts";

export const generateMetadata = titled("Codes.original");

/** 記録の QR の原文を見る画面。 */
export default async function OriginalPage({ params }: PageProps<"/prescriptions/[id]/original">) {
  return <CodeOriginalView id={(await params).id} />;
}
