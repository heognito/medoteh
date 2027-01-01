import { TimingSettings } from "../../../../features/timings/timing-settings.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Timings.title");

/** 薬を飲む時刻を決める画面。 */
export default function TimingsPage() {
  return <TimingSettings />;
}
