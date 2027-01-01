"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { prescriptionListSchema, type Prescription } from "../../contract/prescription.ts";
import type { Handbook } from "../../contract/share.ts";
import { useResource } from "../api.ts";
import { HandbookHeader, handbookPath, HandbookView, printPath, recordsPath } from "../sharing/handbooks.tsx";
import { LoadingState } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { Icon } from "../ui/icons.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { COLUMNS } from "../ui/styles.ts";
import { AddRecordLink, FLOATING_SPACE } from "./add-record-link.tsx";

/** 続いて並ぶ同じ月の記録をまとめる。日付のない記録は `undefined` の組に入れる。 */
function groupByMonth(records: readonly Prescription[]) {
  const groups: { month: string | undefined; records: Prescription[] }[] = [];
  for (const record of records) {
    const month = record.recordedOn?.slice(0, 7);
    const last = groups.at(-1);
    if (last && last.month === month) last.records.push(record);
    else groups.push({ month, records: [record] });
  }
  return groups;
}

/** 記録の日付の札。受診と自己購入を色でも見分けられるようにする。 */
function DateTile({ record: { kind, recordedOn } }: { record: Prescription }) {
  const day = useDayFormat();
  return (
    <span
      aria-hidden
      className={`flex size-16 shrink-0 flex-col items-center justify-center rounded-tile leading-tight ${
        kind === "visit" ? "bg-morning text-on-morning" : "border border-field-line bg-extra text-on-extra"
      }`}
    >
      <span className="heading text-2xl">{recordedOn ? Number(recordedOn.slice(8)) : "－"}</span>
      {recordedOn && <span className="text-sm font-bold">{day.weekday(recordedOn)}</span>}
    </span>
  );
}

/** 一覧の記録 1 件。未購入の薬があることを、開かなくても分かるようにする。 */
function RecordItem({ record }: { record: Prescription }) {
  const t = useTranslations("Prescriptions");
  const tStopping = useTranslations("Stopping");
  const day = useDayFormat();
  // 自己購入では、薬ごとに店を持つ。
  const places = record.hospital ?? [...new Set(record.medications.flatMap(({ shop }) => shop ?? []))].join("、");
  const conditions = record.conditions?.join("、");
  return (
    <li className="border-t border-line">
      <Link className="flex gap-4 py-4" href={`/prescriptions/${record.id}`}>
        <DateTile record={record} />
        <span className="flex min-w-0 flex-1 flex-col">
          {record.recordedOn && <span className="sr-only">{day.full(record.recordedOn)}</span>}
          <span className="flex items-start justify-between gap-2 text-sm font-bold">
            <span className="min-w-0 break-words">
              {[t(`kinds.${record.kind}`), places].filter(Boolean).join("、")}
            </span>
            {record.medications.some(({ acquired }) => !acquired) && (
              <span className="shrink-0 rounded-field bg-notice px-2 text-on-notice">{t("notAcquired")}</span>
            )}
          </span>
          {conditions && <span className="text-lg font-bold break-words">{conditions}</span>}
          {record.medications.map(({ id, name, stopped }) => (
            <span className={`break-words ${conditions ? "text-sm" : "text-lg font-bold"}`} key={id}>
              {name}
              {stopped && (
                <span className="ml-2 inline-block rounded-field border border-field-line px-2 text-xs font-bold">
                  {tStopping("badge")}
                </span>
              )}
            </span>
          ))}
        </span>
      </Link>
    </li>
  );
}

/**
 * 記録の一覧。月ごとに分け、新しい順に並べる。
 * @param props.owner 手帳の持ち主の ID。自分の手帳なら省略する
 */
export function PrescriptionList({ owner = null }: { owner?: number | null }) {
  const title = useTranslations("App")("records");
  return (
    <HandbookView heading={<PageHeader backTo={recordsPath(null)} title={title} />} owner={owner}>
      {(handbooks, current, notices) => <Records current={current} handbooks={handbooks} notices={notices} />}
    </HandbookView>
  );
}

/** {@link PrescriptionList} の中身。ほかの人の手帳では、ごみ箱と、許可のない「記録を追加」を出さない。 */
function Records({
  handbooks,
  current,
  notices,
}: {
  handbooks: readonly Handbook[];
  current: Handbook | null;
  notices: ReactNode;
}) {
  const t = useTranslations();
  const day = useDayFormat();
  const { data, error, reload } = useResource(
    handbookPath(current?.id ?? null, "/prescriptions"),
    prescriptionListSchema,
  );
  const [covered, setCovered] = useState(0);
  const addable = !current || current.newRecord !== null;
  return (
    <>
      <HandbookHeader current={current} handbooks={handbooks} onCover={setCovered} screen="records">
        {data && data.prescriptions.length > 0 && (
          <Link className="flex min-h-12 items-center gap-1 font-bold" href={printPath(current?.id ?? null)}>
            <Icon name="print" />
            {t("Print.open")}
          </Link>
        )}
        {!current && (
          <Link className="ml-3 flex min-h-12 items-center gap-1 font-bold" href="/trash">
            <Icon name="trash" />
            {t("Prescriptions.trash")}
          </Link>
        )}
      </HandbookHeader>
      {notices}
      {addable && <AddRecordLink covered={covered} owner={current?.id ?? null} />}
      {!data && <LoadingState error={error} reload={reload} />}
      {data?.prescriptions.length === 0 && <p>{t(current ? "Sharing.sharedEmpty" : "Prescriptions.empty")}</p>}
      {groupByMonth(data?.prescriptions ?? []).map(({ month, records }) => (
        <section className="flex flex-col gap-2" key={month ?? ""}>
          <h2 className="text-lg font-bold">{month ? day.month(`${month}-01`) : t("Prescriptions.noDate")}</h2>
          <ul className={COLUMNS} data-columns>
            {records.map((record) => (
              <RecordItem key={record.id} record={record} />
            ))}
          </ul>
        </section>
      ))}
      {addable && data && data.prescriptions.length > 0 && <div className={FLOATING_SPACE} />}
    </>
  );
}
