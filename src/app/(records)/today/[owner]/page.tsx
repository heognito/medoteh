import { TodayScreen } from "../../../../features/today/today.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("App.today");

/** ほかの人が今日飲む薬の画面。 */
export default async function SharedTodayPage({ params }: PageProps<"/today/[owner]">) {
  return <TodayScreen owner={Number((await params).owner)} />;
}
