import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { Slip, SlipItem } from "../../contract/slip.ts";
import type { PersonalKind } from "../../domain/personal.ts";
import { doseLabel } from "../prescriptions/prescription-detail.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { patientName, type Part } from "./slip-parts.ts";

/** 印刷するシール 1 件分。 */
export interface PrintedSlip {
  readonly id: number;
  readonly slip: Slip;
  /** QR の原文から作ったか。違えば、手帳の記録から作ったものになる。 */
  readonly original: boolean;
}

/**
 * 隠した値の代わりに置く黒い帯。
 * 元の値を受け取らないので、ページにも PDF にも残らない。長さは、どの値でも同じにする。
 */
export function Redacted() {
  const t = useTranslations("Print");
  return <span aria-label={t("redacted")} className="redacted" role="img" />;
}

/** 値か、書き込める空欄か、黒い帯を見せる。 */
export function PersonalValue({ redacted, children }: { redacted: boolean; children: ReactNode }) {
  if (redacted) return <Redacted />;
  return children ? <span className="min-w-0 break-words">{children}</span> : <span className="blank" />;
}

/** 項目を、見出しと値の組で、幅に入るだけ横に並べる。 */
function Items({ items, redacted }: { items: readonly SlipItem[]; redacted: ReadonlySet<PersonalKind> }) {
  const day = useDayFormat();
  return items.map(({ label, text, day: date, personal }, index) => (
    <span className="mr-[1em] break-words" key={index}>
      {label && <span className="mr-[0.4em] opacity-70">{label}</span>}
      {personal && redacted.has(personal) ? <Redacted /> : date ? day.full(date) : text}
    </span>
  ));
}

/** シールの部分 1 つ。間隔も高さに含めて測れるように、`margin` を使わず `padding` で空ける。 */
export function PartView({ part, redacted }: { part: Part; redacted: ReadonlySet<PersonalKind> }) {
  const t = useTranslations();
  switch (part.kind) {
    case "items":
      return (
        <p className={`pt-[0.3em] text-[0.85em] ${part.own ? "pl-[1em]" : ""}`} data-part>
          <Items items={part.items} redacted={redacted} />
        </p>
      );
    case "medicine":
      return (
        <p className="flex items-baseline justify-between gap-[0.8em] pt-[0.6em]" data-part>
          <span className="min-w-0 text-[1.1em] font-bold break-words">{part.name}</span>
          {part.amount && (
            <span className="max-w-1/2 shrink-0 text-right break-words">
              {part.form
                ? t("Print.amountOf", { label: t(`Prescriptions.${doseLabel(part.form)}`), amount: part.amount })
                : part.amount}
            </span>
          )}
        </p>
      );
    case "usage":
      return (
        <p className="flex items-baseline justify-between gap-[0.8em] pt-[0.2em] pl-[1em]" data-part>
          <span className="min-w-0 break-words">{part.text}</span>
          {part.quantity && <span className="max-w-1/2 shrink-0 text-right break-words">{part.quantity}</span>}
        </p>
      );
  }
}

/**
 * 手帳に貼ったシール 1 枚。続きのシールにも、日付、氏名、何枚目かを書く。
 * @param props.number 何枚目か。1 から数える
 * @param props.total 全部で何枚か
 */
export function SlipView({
  printed: { slip, original },
  number,
  total,
  redacted,
  children,
}: {
  printed: PrintedSlip;
  number: number;
  total: number;
  redacted: ReadonlySet<PersonalKind>;
  children?: ReactNode;
}) {
  const t = useTranslations();
  const day = useDayFormat();
  return (
    <article className="slip">
      <header className="border-b border-current pb-[0.4em]">
        <p className="flex items-baseline justify-between gap-[1em]">
          <span className="text-[1.35em] font-bold">{slip.day ? day.full(slip.day) : t("Prescriptions.noDate")}</span>
          {total > 1 && (
            <span className="shrink-0 text-[0.85em]">
              {number > 1 && `${t("Print.continued")} `}
              {t("Print.of", { number, total })}
            </span>
          )}
        </p>
        <p className="flex items-baseline gap-[0.5em]">
          <PersonalValue redacted={redacted.has("name")}>{patientName(slip)?.text}</PersonalValue>
          <span className="shrink-0">{t("Print.honorific")}</span>
        </p>
      </header>
      <div className="slip-body" data-body>
        {children}
      </div>
      {/* 薬局が出したシールと取り違えないように、どこから作ったかを必ず書く。 */}
      <footer className="text-right text-[0.7em] opacity-70">
        {t(original ? "Print.fromOriginal" : "Print.fromRecord")}
      </footer>
    </article>
  );
}
