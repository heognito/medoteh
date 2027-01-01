"use client";

import Link from "next/link";
import { NextIntlClientProvider, useLocale, useTimeZone, useTranslations } from "next-intl";
import { createContext, useContext, type ReactNode } from "react";
import { handbookListSchema, type Handbook } from "../../contract/share.ts";
import { useResource } from "../api.ts";
import { LoadingState } from "../ui/controls.tsx";
import { PageTitle } from "../ui/page-header.tsx";
import { PinnedHeader } from "../ui/pinned-header.tsx";
import { MailStops } from "./mail-stops.tsx";

/** 手帳を切り替えられる画面と、その URL。 */
const SCREENS = {
  today: { title: "today", own: "/", of: (id: number) => `/today/${id}` },
  records: { title: "records", own: "/prescriptions", of: (id: number) => `/prescriptions/shared/${id}` },
} as const;

/**
 * 手帳ごとにある API の URL を作る。
 * @param owner 手帳の持ち主の ID。自分の手帳なら `null`
 * @param path 自分の手帳での、`/api/v1` の後ろの部分
 */
export const handbookPath = (owner: number | null, path: string): string =>
  owner === null ? path : `/handbooks/${owner}${path}`;

/** 記録の一覧の画面の URL。`owner` は、自分の手帳なら `null` とする。 */
export const recordsPath = (owner: number | null): string =>
  owner === null ? SCREENS.records.own : SCREENS.records.of(owner);

/** 記録を選んで印刷する画面の URL。 */
export const printPath = (owner: number | null): string => `${recordsPath(owner)}/print`;

/** 開いている手帳の持ち主の ID。{@link HandbookView} の外と、自分の手帳では `null`。 */
const HandbookOwner = createContext<number | null>(null);

/**
 * 開いている手帳の持ち主の ID を返す。自分の手帳なら `null`。
 * 時刻や候補を読む部品は、これと {@link handbookPath} で、持ち主のものを読む。
 */
export const useHandbookOwner = (): number | null => useContext(HandbookOwner);

/** 持ち主の表示名。付けていなければログイン名を使う（R-49）。 */
export const ownerName = ({ name, loginName }: Handbook): string => name ?? loginName;

/**
 * 誰の手帳を見ているかと、切り替えるリンク。共有を受けていない人には、何も出さない。
 * 誰の薬かを取り違えないよう、固定する見出しの中に置く。
 */
function HandbookSwitch({
  handbooks,
  current,
  screen,
}: {
  handbooks: readonly Handbook[];
  current: Handbook | null;
  screen: keyof typeof SCREENS;
}) {
  const t = useTranslations("Sharing");
  if (handbooks.length === 0) return null;
  const { own, of } = SCREENS[screen];
  const links = [
    { href: own, label: t("own"), selected: current === null },
    ...handbooks.map((handbook) => ({
      href: of(handbook.id),
      label: t("of", { name: ownerName(handbook) }),
      selected: handbook.id === current?.id,
    })),
  ];
  return (
    <nav aria-label={t("handbooks")} className="flex flex-wrap gap-2 pt-2">
      {links.map(({ href, label, selected }) => (
        <Link
          aria-current={selected ? "page" : undefined}
          className="flex min-h-11 max-w-full min-w-0 items-center rounded-field border border-field-line bg-field px-3 font-bold aria-[current=page]:border-ink aria-[current=page]:bg-extra aria-[current=page]:text-on-extra aria-[current=page]:inset-ring-1 aria-[current=page]:inset-ring-ink"
          href={href}
          key={href}
        >
          <span className="truncate">{label}</span>
        </Link>
      ))}
    </nav>
  );
}

/**
 * 「今日」と「記録」の見出し。共有を受けていれば、手帳の切り替えも固定する。
 * @param props.children 見出しの右端に置く操作
 * @param props.onCover 固定した部分が隠す高さ（px）が変わったときに呼ばれる
 */
export function HandbookHeader({
  handbooks,
  current,
  screen,
  onCover,
  children,
}: {
  handbooks: readonly Handbook[];
  current: Handbook | null;
  screen: keyof typeof SCREENS;
  onCover?: (height: number) => void;
  children?: ReactNode;
}) {
  const t = useTranslations("App");
  return (
    <PinnedHeader {...(onCover && { onCover })}>
      <PageTitle title={t(SCREENS[screen].title)}>{children}</PageTitle>
      <HandbookSwitch current={current} handbooks={handbooks} screen={screen} />
    </PinnedHeader>
  );
}

/**
 * 見ている手帳と、切り替えられる手帳を渡す。ほかの人の手帳では、日時を持ち主のいる場所の時計で見せる（ADR-0018）。
 * @param props.owner 手帳の持ち主の ID。自分の手帳なら `null`
 * @param props.heading ほかの人の手帳を調べている間と、開けなかったときに出す見出し。戻る先も入れる
 * @param props.children 切り替えられる手帳、今の手帳（自分のものなら `null`）、見出しの下に置く知らせを受け取って描く関数
 */
export function HandbookView({
  owner,
  heading,
  children,
}: {
  owner: number | null;
  heading: ReactNode;
  children: (handbooks: readonly Handbook[], current: Handbook | null, notices: ReactNode) => ReactNode;
}) {
  const locale = useLocale();
  const timeZone = useTimeZone();
  const { data, error, reload } = useResource("/handbooks", handbookListSchema);
  const handbooks = data?.handbooks ?? [];
  const notices = <MailStops onChanged={reload} stops={data?.mailStops ?? []} />;
  // 自分の手帳は、共有を調べ終わるのを待たずに見せる。
  if (owner === null) return children(handbooks, null, notices);
  const current = handbooks.find(({ id }) => id === owner);
  if (!current) {
    return (
      <>
        {heading}
        <LoadingState error={data ? "not_found" : error} reload={reload} />
      </>
    );
  }
  return (
    <NextIntlClientProvider locale={locale} timeZone={current.timeZone ?? timeZone}>
      <HandbookOwner value={owner}>{children(handbooks, current, notices)}</HandbookOwner>
    </NextIntlClientProvider>
  );
}
