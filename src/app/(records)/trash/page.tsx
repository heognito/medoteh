import { TrashList } from "../../../features/prescriptions/trash-list.tsx";
import { titled } from "../../page-metadata.ts";

export const generateMetadata = titled("Trash.title");

/** ごみ箱の画面。 */
export default function TrashPage() {
  return <TrashList />;
}
