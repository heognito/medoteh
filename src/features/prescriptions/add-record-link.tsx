"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { recordsPath } from "../sharing/handbooks.tsx";
import { Icon } from "../ui/icons.tsx";
import { PRIMARY_LINK } from "../ui/styles.ts";

/**
 * 記録を追加するボタン。スクロールして見えなくなったら、同じボタンを画面の右下に浮かべる（R-07）。
 * 浮いたボタンが一覧の最後に重ならないよう、使う側は一覧の下に {@link FLOATING_SPACE} を置く。
 * @param props.covered 画面の上に固定した見出しが隠す高さ（px）。その下に入ったときも、見えなくなったものとする
 * @param props.owner 足す手帳の持ち主の ID。自分の手帳なら `null`
 */
export function AddRecordLink({ covered, owner }: { covered: number; owner: number | null }) {
  const label = useTranslations("Prescriptions")("add");
  const href = `${recordsPath(owner)}/new`;
  const original = useRef<HTMLAnchorElement>(null);
  const [floating, setFloating] = useState(false);
  useEffect(() => {
    // 少しでも見えている間は、同じボタンを 2 つ見せない。
    const observer = new IntersectionObserver(([entry]) => setFloating(!entry!.isIntersecting), {
      rootMargin: `-${covered}px 0px 0px`,
    });
    observer.observe(original.current!);
    return () => observer.disconnect();
  }, [covered]);
  const content = (
    <>
      <Icon name="add" />
      {label}
    </>
  );
  return (
    <>
      <Link className={`${PRIMARY_LINK} w-full max-w-xl`} href={href} ref={original}>
        {content}
      </Link>
      {floating && (
        <Link
          // 下のメニュー（4rem）の上に置く。広い画面では、中央に寄せた内容（64rem）の右端に合わせる。
          className={`${PRIMARY_LINK} fixed right-[max(1rem,calc((100%-var(--rail)-64rem)/2+1rem))] bottom-20 z-10 shadow-lg side:bottom-4`}
          href={href}
        >
          {content}
        </Link>
      )}
    </>
  );
}

/** 一覧の下に置く余白のクラス。浮いたボタンの高さと、その上下の間隔の分を空ける。 */
export const FLOATING_SPACE = "h-14 shrink-0";
