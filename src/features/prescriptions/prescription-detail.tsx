"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { prescriptionSchema, type Prescription } from "../../contract/prescription.ts";
import type { Handbook } from "../../contract/share.ts";
import { callApi, useAction, useResource, type ApiError } from "../api.ts";
import { DosageText } from "../dosages/dosage-text.tsx";
import { HandbookView, ownerName, recordsPath } from "../sharing/handbooks.tsx";
import { StockPanel } from "../stock/stock-panel.tsx";
import { MedicationStatus } from "../stopping/medication-status.tsx";
import { RecordStatus } from "../stopping/record-status.tsx";
import { DangerButton, ErrorMessage, LoadingState, SwitchField } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { PageHeader, PageTitle } from "../ui/page-header.tsx";
import { PinnedHeader } from "../ui/pinned-header.tsx";
import { COLUMNS, PANEL, TEXT_LINK } from "../ui/styles.ts";
import { UnitIcon } from "../units/unit-icon.tsx";
import { useUnitName } from "../units/unit-name.ts";

/** 見出しと値の 1 行。値がなければ表示しない。 */
export function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return value ? (
    <div className="flex gap-3">
      <dt className="w-32 shrink-0 text-sub">{label}</dt>
      <dd className="min-w-0 break-words whitespace-pre-wrap">{value}</dd>
    </div>
  ) : null;
}

/** 金額の表示。未入力なら表示せず、0 円とは区別する。 */
function useYen() {
  const t = useTranslations("Prescriptions");
  return (value: number | null | undefined) => (value == null ? null : t("yen", { value }));
}

/** 薬 1 つと、「購入済」の切り替え（R-05）。許可のない操作は出さず、状態だけを見せる。 */
function MedicationItem({
  medication,
  record: { id: recordId, owner, can },
  onChanged,
}: {
  medication: Prescription["medications"][number];
  record: Prescription;
  onChanged: () => void;
}) {
  const t = useTranslations("Prescriptions");
  const yen = useYen();
  const day = useDayFormat();
  const { pending, error, run } = useAction();
  const manageable = can.manage;
  const unitName = useUnitName()(medication.unit);
  const daysLabel = medication.dosageForm === "as_needed" ? "timesValue" : "daysValue";
  return (
    <li className={PANEL}>
      <div className="flex items-center gap-3">
        <UnitIcon className="size-10" icon={medication.unit.icon} />
        <h3 className="min-w-0 flex-1 text-xl font-bold break-words">{medication.name}</h3>
        {medication.added && (
          <span className="shrink-0 rounded-field border border-field-line px-2 text-sm font-bold">
            {t("addedLater")}
          </span>
        )}
      </div>
      {medication.dosage && (
        <p>
          <span className="sr-only">{t("usage")} </span>
          <DosageText dosage={medication.dosage} unitName={unitName} />
        </p>
      )}
      {medication.usage &&
        (medication.dosage ? (
          <p className="break-words whitespace-pre-wrap">{medication.usage}</p>
        ) : (
          <p className="self-start rounded-field bg-morning px-3 py-1 font-bold whitespace-pre-wrap text-on-morning">
            <span className="sr-only">{t("usage")} </span>
            {medication.usage}
          </p>
        ))}
      <dl className="flex flex-col gap-1">
        <Row label={t("medicationKind")} value={t(`medicationKinds.${medication.kind}`)} />
        <Row label={t("dosageForm")} value={t(`dosageForms.${medication.dosageForm}`)} />
        <Row
          label={t(doseLabel(medication.dosageForm))}
          value={medication.doseAmount && `${medication.doseAmount} ${unitName}`}
        />
        <Row
          label={t(medication.dosageForm === "as_needed" ? "times" : "days")}
          value={medication.days === null ? null : t(daysLabel, { count: medication.days })}
        />
        <Row label={t("total")} value={medication.totalAmount && `${medication.totalAmount} ${unitName}`} />
        <Row label={t("shop")} value={medication.shop} />
        <Row label={t("purchasedOn")} value={medication.purchasedOn && day.full(medication.purchasedOn)} />
        <Row label={t("paidAt.otc")} value={yen(medication.paidYen)} />
      </dl>
      <StockPanel can={can} medication={medication} onChanged={onChanged} unitName={unitName} />
      <MedicationStatus
        manageable={manageable}
        medication={medication}
        onChanged={onChanged}
        owner={owner}
        recordId={recordId}
      />
      {!manageable && !medication.acquired && <p className="font-bold">{t("notAcquired")}</p>}
      {manageable && (
        <SwitchField
          aria-label={t("acquiredSwitch", { name: medication.name })}
          checked={medication.acquired}
          disabled={pending}
          label={t(medication.acquired ? "acquired" : "notAcquired")}
          onChange={(event) => {
            const acquired = event.target.checked;
            void run(async () => {
              await callApi("PUT", `/medications/${medication.id}/acquisition`, { acquired });
              onChanged();
            });
          }}
        />
      )}
      <ErrorMessage code={error} />
    </li>
  );
}

/** 剤形ごとの「用量」の意味に合う見出しを選ぶ（docs/architecture/dose-engine.md）。 */
export function doseLabel(form: Prescription["medications"][number]["dosageForm"]) {
  if (form === "as_needed") return "dosePerUse";
  return form === "internal" || form === "decoction" || form === "hot_water" ? "dosePerDay" : "doseWhole";
}

/**
 * 記録をごみ箱に入れるボタン。後から戻せるので、確認は求めない（R-45）。
 * ほかの人の記録では、戻せるのが持ち主だけであることを、押す前に伝える（R-46）。
 */
function DeleteButton({ id, owner }: { id: number; owner: number | null }) {
  const t = useTranslations("Prescriptions");
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <>
      <ErrorMessage code={error} />
      <DangerButton
        disabled={pending}
        onClick={() =>
          run(async () => {
            await callApi("DELETE", `/prescriptions/${id}`);
            // 「戻る」で、もう開けない記録に戻らないようにする。
            router.replace(recordsPath(owner));
          })
        }
      >
        {t("moveToTrash")}
      </DangerButton>
      <p className="text-center text-sm text-sub">{t(owner === null ? "trashHelp" : "sharedTrashHelp")}</p>
    </>
  );
}

/** 記録 1 件の画面。ほかの人の記録では、誰のものかを見出しに出し、許可のない操作を出さない。 */
export function PrescriptionDetail({ id }: { id: string }) {
  const { data: record, error, reload } = useResource(`/prescriptions/${id}`, prescriptionSchema);
  const title = useTranslations("App")("records");
  // 読めるまでは誰の記録か分からないので、自分の一覧に戻す。
  const heading = <PageHeader backTo={recordsPath(record?.owner ?? null)} title={title} />;
  if (!record) {
    return (
      <>
        {heading}
        <LoadingState error={error} reload={reload} />
      </>
    );
  }
  return (
    <HandbookView heading={heading} owner={record.owner}>
      {(_, current) => <Detail current={current} error={error} record={record} reload={reload} />}
    </HandbookView>
  );
}

/** {@link PrescriptionDetail} の中身。`current` は、ほかの人の手帳のときだけある。 */
function Detail({
  record,
  current,
  error,
  reload,
}: {
  record: Prescription;
  current: Handbook | null;
  error: ApiError["code"] | undefined;
  reload: () => void;
}) {
  const t = useTranslations("Prescriptions");
  const tSharing = useTranslations("Sharing");
  const yen = useYen();
  const day = useDayFormat();
  const { id, can } = record;
  const { recordedOn, visitedOn, dispensedOn, payments } = record;
  const visit = record.kind === "visit";
  return (
    <>
      {/* 画面の端まで色を付け、受診と自己購入をひと目で見分けられるようにする。 */}
      <PinnedHeader
        className={`flex flex-col gap-1 rounded-b-panel pb-4 ${
          visit ? "bg-morning text-on-morning" : "border-b border-line bg-extra text-on-extra"
        }`}
      >
        <PageTitle backTo={recordsPath(record.owner)} title={t(`kinds.${record.kind}`)}>
          {can.edit.includes("content") && (
            <Link className="flex min-h-12 items-center font-bold" href={`/prescriptions/${id}/edit`}>
              {t("edit")}
            </Link>
          )}
        </PageTitle>
        {current && <p className="font-bold break-words">{tSharing("of", { name: ownerName(current) })}</p>}
        <p className="heading text-3xl">{recordedOn ? day.full(recordedOn) : t("noDate")}</p>
        {record.conditions && <p className="text-lg font-bold break-words">{record.conditions.join("、")}</p>}
        <p className="break-words">{[record.hospital, record.pharmacy].filter(Boolean).join("、")}</p>
        {/* 上の日付は調剤日を優先するので、受診日が違うときだけ両方を書く。 */}
        {visitedOn && dispensedOn && visitedOn !== dispensedOn && (
          <dl>
            <Row label={t("visitedOn")} value={day.full(visitedOn)} />
            <Row label={t("dispensedOn")} value={day.full(dispensedOn)} />
          </dl>
        )}
      </PinnedHeader>
      <ErrorMessage code={error} />
      <h2 className="heading text-xl">{t("medications")}</h2>
      <ul className={COLUMNS} data-columns>
        {record.medications.map((medication) => (
          <MedicationItem key={medication.id} medication={medication} onChanged={reload} record={record} />
        ))}
      </ul>
      <div className={COLUMNS}>
        {payments?.totalYen != null && (
          <section className="flex flex-col gap-2 border-t border-line pt-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-bold">{t("totalPaid")}</h2>
              <p className="heading text-2xl">{yen(payments.totalYen)}</p>
            </div>
            <dl className="flex flex-col gap-1">
              <Row label={t("paidAt.hospital")} value={yen(payments.hospitalYen)} />
              <Row label={t("paidAt.pharmacy")} value={yen(payments.pharmacyYen)} />
            </dl>
          </section>
        )}
        {record.note && (
          <section className="flex flex-col gap-2 border-t border-line pt-4">
            <h2 className="font-bold">{t("note")}</h2>
            <p className="break-words whitespace-pre-wrap">{record.note}</p>
          </section>
        )}
      </div>
      {record.hasOriginal && (
        <Link className={TEXT_LINK} href={`/prescriptions/${id}/original`}>
          {t("showOriginal")}
        </Link>
      )}
      {can.manage && <RecordStatus onChanged={reload} record={record} />}
      {can.delete && <DeleteButton id={id} owner={record.owner} />}
    </>
  );
}
