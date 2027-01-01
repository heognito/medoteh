import { SmtpSettings } from "../../../../features/notifications/smtp-settings.tsx";
import { titled } from "../../../page-metadata.ts";

export const generateMetadata = titled("Notifications.server");

/** 送信に使うメールサーバーの設定の画面。 */
export default function SmtpPage() {
  return <SmtpSettings />;
}
