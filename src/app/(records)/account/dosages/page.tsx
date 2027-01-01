import { PresetSettings } from "../../../../features/dosages/preset-settings.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Dosage.presets");

/** よく使う用法を足したり、直したりする画面。 */
export default function DosagesPage() {
  return <PresetSettings />;
}
