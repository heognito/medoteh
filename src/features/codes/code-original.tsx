"use client";

import { useTranslations } from "next-intl";
import { codeOriginalSchema } from "../../contract/code.ts";
import { useResource } from "../api.ts";
import { Row } from "../prescriptions/prescription-detail.tsx";
import { LoadingState } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { PageHeader } from "../ui/page-header.tsx";
import { COLUMNS, PANEL, SUMMARY } from "../ui/styles.ts";

/** 記録の QR の原文を見る画面（R-24a）。見るだけで、直すことはできない。 */
export function CodeOriginalView({ id }: { id: string }) {
  const t = useTranslations("Codes");
  const day = useDayFormat();
  const { data, error, reload } = useResource(`/prescriptions/${id}/original`, codeOriginalSchema);
  return (
    <>
      <PageHeader backTo={`/prescriptions/${id}`} title={t("original")} />
      {!data && <LoadingState error={error} reload={reload} />}
      {data && (
        <>
          <p>{t("originalHelp")}</p>
          <ul className={COLUMNS} data-columns>
            {data.sections.map(({ title, items }, position) => (
              <li className={PANEL} key={position}>
                <h2 className="text-lg font-bold">{title ?? t("other")}</h2>
                <dl className="flex flex-col gap-1">
                  {items.map((item, index) => (
                    <Row
                      key={index}
                      label={item.label ?? t("other")}
                      value={item.day ? day.full(item.day) : item.text}
                    />
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <details>
            <summary className={SUMMARY}>{t("originalText")}</summary>
            <p className="break-all whitespace-pre-wrap">{data.text}</p>
          </details>
        </>
      )}
    </>
  );
}
