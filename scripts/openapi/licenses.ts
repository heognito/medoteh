import * as license from "../../src/contract/license.ts";
import type { Routes } from "./operation.ts";

/** このアプリと、一緒に配っているもののライセンスの API。 */
export const licenses: Routes = {
  "/api/v1/licenses": {
    get: { summary: "ライセンスの一覧を返す", output: license.licenseListSchema },
  },
  "/api/v1/licenses/{id}": {
    get: { summary: "ライセンスの文を 1 件返す", output: license.licenseSchema },
  },
};
