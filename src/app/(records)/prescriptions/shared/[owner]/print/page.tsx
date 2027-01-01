import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PrintRecords } from "../../../../../../features/printing/print-records.tsx";

/** 「PDF に保存」で付くファイル名になるので、アプリの名前を付けない。氏名も入れない。 */
export async function generateMetadata(): Promise<Metadata> {
  return { title: { absolute: (await getTranslations("Print"))("documentTitle") } };
}

/** 共有を受けた記録を選んで印刷する画面。 */
export default async function SharedPrintPage({ params }: PageProps<"/prescriptions/shared/[owner]/print">) {
  return <PrintRecords owner={Number((await params).owner)} />;
}
