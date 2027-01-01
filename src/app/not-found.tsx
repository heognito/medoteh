import Link from "next/link";
import { useTranslations } from "next-intl";
import { PageHeader } from "../features/ui/page-header.tsx";
import { TEXT_LINK } from "../features/ui/styles.ts";
import { titled } from "./page-metadata.ts";

export const generateMetadata = titled("Errors.not_found");

/** ページがないときの画面。Next.js の標準の画面は、CSP で禁じているインラインの style を使う。 */
export default function NotFound() {
  const t = useTranslations();
  return (
    <>
      <PageHeader title={t("Errors.not_found")} />
      <Link className={TEXT_LINK} href="/prescriptions">
        {t("App.records")}
      </Link>
    </>
  );
}
