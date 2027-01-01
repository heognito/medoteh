"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Display } from "../../domain/display.ts";
import type { PersonalKind } from "../../domain/personal.ts";
import { CoverFonts } from "../display/theme-fonts.tsx";
import { arrangeFlat, imposeBooklet, type Side } from "./booklet.ts";
import { BackCover, FrontCover } from "./cover.tsx";
import { paginate, toSections, type Part } from "./slip-parts.ts";
import { PartView, SlipView, type PrintedSlip } from "./slip-view.tsx";

/** 用紙。大きさは `src/app/print.css` で決める。 */
export const PAPERS = ["a5", "a6", "b5", "b6"] as const;

/** とじ方（R-60f）。 */
export const BINDINGS = ["booklet", "flat"] as const;

/** 画面の幅から決まる端数で、測った高さがわずかに違っても、はみ出さないようにする余裕（px）。 */
const SLACK = 2;

/** 印刷のしかた。 */
export interface PrintSettings {
  readonly paper: (typeof PAPERS)[number];
  readonly binding: (typeof BINDINGS)[number];
  readonly redacted: readonly PersonalKind[];
  /** 表紙に書く氏名。 */
  readonly name: string;
}

/** 紙の半分に置くもの。`number` は、冊子や束の中でのページの番号。 */
type Page =
  | { readonly kind: "front" | "back" | "memo" }
  | {
      readonly kind: "slip";
      readonly printed: PrintedSlip;
      readonly parts: readonly Part[];
      readonly index: number;
      readonly total: number;
      readonly number: number;
    };

/** 何も貼っていないページ。罫線を背景で描くと、PDF で一部が消えることがあるので、枠の線で描く。 */
const Memo = () => (
  <div className="memo">
    {Array.from({ length: 16 }, (_, index) => (
      <div key={index} />
    ))}
  </div>
);

/**
 * 印刷する紙を、できあがりと同じ形で並べる。画面では幅に合わせて縮め、印刷では実寸になる。
 * `main` の直下に置く。印刷では、これだけを紙に出す（src/app/print.css）。
 * @param props.onReady 紙に割り付け終えたか。変わったときに呼ばれる
 */
export function Sheets({
  slips,
  settings: { paper, binding, redacted: kinds, name },
  theme,
  onReady,
}: {
  slips: readonly PrintedSlip[];
  settings: PrintSettings;
  onReady: (sides: number) => void;
} & Pick<Display, "theme">) {
  const t = useTranslations("Print");
  const root = useRef<HTMLElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  // 手帳を使い始めた日に当たるので、印刷する中で一番古い記録の日とする。日付のない記録だけなら、書かない。
  const issuedOn = slips.flatMap(({ slip }) => slip.day ?? []).toSorted()[0] ?? null;
  const redacted = useMemo(() => new Set(kinds), [kinds]);
  const sections = useMemo(() => slips.map(({ slip }) => toSections(slip, redacted)), [slips, redacted]);
  /** 割り付けた結果。`of` が今の内容と違えば、測り直しているところである。 */
  const [layout, setLayout] = useState<{ of: typeof sections; pages: Part[][][] }>();

  useEffect(() => {
    const element = root.current!;
    const fit = new ResizeObserver(() => {
      const width = element.clientWidth;
      const sheet = measure.current!.offsetWidth;
      if (width > 0 && sheet > 0) element.style.setProperty("--scale", String(Math.min(1, width / sheet)));
    });
    fit.observe(element);
    return () => fit.disconnect();
  }, [paper]);

  useEffect(() => {
    const samples = [...measure.current!.querySelectorAll<HTMLElement>("[data-sample]")];
    // 書体が届くと高さが変わるので、そのたびに測り直す。
    const observer = new ResizeObserver(() => {
      // 印刷に切り替わると写しは消え、高さが 0 になる。ここで割り付け直すと、紙に出る内容が崩れる。
      if (measure.current!.offsetWidth === 0) return;
      setLayout({
        of: sections,
        pages: samples.map((sample, index) => {
          const capacity = sample.querySelector("[data-body]")!.getBoundingClientRect().height - SLACK;
          const heights = [...sample.querySelectorAll("[data-measured] > [data-part]")].map(
            (part) => part.getBoundingClientRect().height,
          );
          return paginate(sections[index]!, heights, capacity);
        }),
      });
    });
    for (const column of measure.current!.querySelectorAll("[data-measured], [data-body]")) observer.observe(column);
    return () => observer.disconnect();
  }, [sections, paper, name]);

  const sides = useMemo((): Side<Page>[] => {
    if (layout?.of !== sections) return [];
    // 冊子では、表紙が 1 ページ目になる。
    const first = binding === "booklet" ? 2 : 1;
    const pages = layout.pages
      .flatMap((own, index) =>
        own.map((parts, part) => ({ printed: slips[index]!, parts, index: part + 1, total: own.length })),
      )
      .map((page, position): Page => ({ kind: "slip", ...page, number: position + first }));
    return binding === "booklet"
      ? imposeBooklet<Page>({ kind: "front" }, pages, { kind: "back" }, { kind: "memo" })
      : arrangeFlat<Page>({ kind: "front" }, pages, { kind: "memo" });
  }, [layout, sections, slips, binding]);
  useEffect(() => onReady(sides.length), [onReady, sides.length]);

  const caption = (index: number) => {
    if (binding === "flat") return t("page", { number: index + 1 });
    return t(index % 2 === 0 ? "front" : "reverse", { number: Math.floor(index / 2) + 1 });
  };
  const half = (page: Page) => (
    <div className="half" data-kind={page.kind === "front" || page.kind === "back" ? "cover" : page.kind}>
      {page.kind === "front" && <FrontCover issuedOn={issuedOn} name={name.trim()} theme={theme} />}
      {page.kind === "back" && <BackCover theme={theme} />}
      {page.kind === "memo" && <Memo />}
      {page.kind === "slip" && (
        <SlipView number={page.index} printed={page.printed} redacted={redacted} total={page.total}>
          {page.parts.map((part, index) => (
            <PartView key={index} part={part} redacted={redacted} />
          ))}
        </SlipView>
      )}
      {page.kind !== "front" && page.kind !== "back" && (
        <p className="page-number">{page.kind === "slip" && page.number}</p>
      )}
    </div>
  );
  return (
    // テーマの色は、ここで決め直さないと、画面の暗いときの色を引き継ぐ。
    <section aria-label={t("preview")} className="print-sheets" data-paper={paper} data-theme={theme} ref={root}>
      <CoverFonts theme={theme} />
      <div aria-hidden className="print-measure" ref={measure}>
        {slips.map((printed, index) => (
          <div className="sheet" data-sample key={printed.id}>
            <div className="half">
              {/* 何枚目かが付く、続きのシールの高さで測る。 */}
              <SlipView number={2} printed={printed} redacted={redacted} total={2} />
              <p className="page-number" />
            </div>
            <div className="half h-auto!">
              <div className="slip">
                <div data-measured>
                  {sections[index]!.flat().map((part, position) => (
                    <PartView key={position} part={part} redacted={redacted} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
      <ol>
        {sides.map(({ left, right }, index) => (
          <li className="sheet-item" key={index}>
            <p className="sheet-caption pt-4 pb-1 text-sm font-bold">{caption(index)}</p>
            <div className="sheet-frame">
              <div className="sheet">
                {half(left)}
                {right && half(right)}
                {binding === "booklet" && <div className="fold" data-fold />}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
