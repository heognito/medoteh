import { CodeImport } from "../../../../features/codes/code-import.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Codes.title");

/** お薬手帳の QR から記録を登録する画面。 */
export default function ImportPage() {
  return <CodeImport />;
}
