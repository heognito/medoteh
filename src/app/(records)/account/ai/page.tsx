import { AiSettings } from "../../../../features/ai/ai-settings.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Ai.title");

/** 用法の AI 自動判別の設定の画面。 */
export default function AiPage() {
  return <AiSettings />;
}
