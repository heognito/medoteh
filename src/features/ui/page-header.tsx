import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Icon } from "./icons.tsx";
import { PinnedHeader } from "./pinned-header.tsx";

/** {@link PageTitle} と {@link PageHeader} の引数。 */
interface PageTitleProps {
  title: string;
  icon?: ReactNode;
  backTo?: string;
  onBack?: () => void;
  children?: ReactNode;
}

/**
 * 画面の名前と、戻るボタン。固定する部分にほかの内容も入れる画面だけが、`PinnedHeader` の中で直接使う。
 * @param props.title 画面の名前
 * @param props.icon 名前の前に置く絵
 * @param props.backTo 1 つ上の画面。下のメニューから直接開く画面では省略する
 * @param props.onBack 同じ画面の中で前に戻る処理。`backTo` の代わりに渡す
 * @param props.children 右端に置く操作
 */
export function PageTitle({ title, icon, backTo, onBack, children }: PageTitleProps) {
  const t = useTranslations("App");
  const back = "-ml-3 flex size-12 items-center justify-center";
  return (
    <header className="flex min-h-12 items-center gap-1">
      {backTo && (
        <Link aria-label={t("back")} className={back} href={backTo}>
          <Icon name="back" />
        </Link>
      )}
      {onBack && (
        <button aria-label={t("back")} className={back} onClick={onBack} type="button">
          <Icon name="back" />
        </button>
      )}
      {icon}
      <h1 className={`heading min-w-0 flex-1 break-words ${backTo || onBack ? "text-2xl" : "text-3xl"}`}>{title}</h1>
      {children}
    </header>
  );
}

/**
 * 画面の一番上の見出し。どの画面でも、スクロールしても上に残す（R-53b）。
 * @param props.onCover 固定した部分が隠す高さ（px）が変わったときに呼ばれる
 */
export function PageHeader({ onCover, ...title }: PageTitleProps & { onCover?: (height: number) => void }) {
  return (
    <PinnedHeader {...(onCover && { onCover })}>
      <PageTitle {...title} />
    </PinnedHeader>
  );
}
