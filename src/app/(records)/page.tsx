import { TodayScreen } from "../../features/today/today.tsx";
import { titled } from "../page-metadata.ts";

export const generateMetadata = titled("App.today");

/** 最初の画面。今日飲む薬を出す。 */
export default function HomePage() {
  return <TodayScreen />;
}
