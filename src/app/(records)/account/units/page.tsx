import { UnitSettings } from "../../../../features/units/unit-settings.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Units.title");

/** 自分の単位を足したり、直したりする画面。 */
export default function UnitsPage() {
  return <UnitSettings />;
}
