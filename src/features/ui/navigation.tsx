"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons.tsx";

/** メニューの項目。`paths` で始まる画面を開いている間、選んだ状態にする。 */
const ITEMS = [
  { name: "today", href: "/", paths: ["/today"] },
  { name: "records", href: "/prescriptions", paths: ["/prescriptions", "/trash"] },
  { name: "account", href: "/account", paths: ["/account", "/users"] },
] as const;

/** 長押しとみなすまでの時間（ミリ秒）。端末が自分のメニューを出す 500 ミリ秒より短くする。 */
const LONG_PRESS = 400;

/**
 * メニューの項目 1 つ。
 * 端末の文字を大きくしていると、名前が幅に入らないことがある。そのときは「…」で省略し、
 * マウスを重ねるか、長押しするか、キーボードで選んだときに、名前全体を吹き出しで見せる。
 */
function Item({ name, href, current }: { name: (typeof ITEMS)[number]["name"]; href: string; current: boolean }) {
  const label = useTranslations("App")(name);
  const text = useRef<HTMLSpanElement>(null);
  const timer = useRef<number>(undefined);
  /** 長押しで吹き出しを出したか。指を離したときに、画面を移らないようにするために使う。 */
  const pressed = useRef(false);
  const [tip, setTip] = useState(false);
  useEffect(() => () => clearTimeout(timer.current), []);

  const truncated = () => text.current !== null && text.current.scrollWidth > text.current.clientWidth;
  const hide = () => {
    clearTimeout(timer.current);
    setTip(false);
  };
  return (
    <Link
      aria-current={current ? "page" : undefined}
      className="relative flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-sm font-bold text-sub select-none [-webkit-touch-callout:none] aria-[current=page]:text-primary side:flex-none"
      // 長押しがリンクのドラッグになると、吹き出しがすぐに消える。
      draggable={false}
      href={href}
      onBlur={hide}
      onClick={(event) => {
        if (pressed.current) event.preventDefault();
        pressed.current = false;
      }}
      onContextMenu={(event) => {
        // 長押しで出る端末のメニューが、吹き出しに重ならないようにする。右クリックのメニューは残す。
        if (pressed.current) event.preventDefault();
      }}
      onFocus={(event) => setTip(event.target.matches(":focus-visible") && truncated())}
      onPointerCancel={hide}
      onPointerDown={(event) => {
        pressed.current = false;
        if (event.pointerType === "mouse" || !truncated()) return;
        timer.current = window.setTimeout(() => {
          pressed.current = true;
          setTip(true);
        }, LONG_PRESS);
      }}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setTip(truncated());
      }}
      onPointerLeave={hide}
      onPointerUp={(event) => {
        if (event.pointerType !== "mouse") hide();
      }}
    >
      <Icon name={name} />
      <span className="max-w-full truncate" ref={text}>
        {label}
      </span>
      {tip && (
        // 名前はリンクの中にもあるので、読み上げでは 2 度読ませない。
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-full mb-1 rounded-field bg-ink px-3 py-2 whitespace-nowrap text-ground side:bottom-auto side:left-full side:mb-0 side:ml-1"
          data-tip
        >
          {label}
        </span>
      )}
    </Link>
  );
}

/** ログインした後のメニュー。縦に持ったスマホでは親指の届く下に、広い画面と低い画面では左に置く。 */
export function Navigation() {
  const t = useTranslations("App");
  const pathname = usePathname();
  return (
    <nav
      aria-label={t("navigation")}
      className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-bar side:inset-y-0 side:right-auto side:w-(--rail) side:flex-col side:justify-center side:gap-2 side:border-t-0 side:border-r"
    >
      {ITEMS.map(({ name, href, paths }) => (
        <Item
          current={pathname === href || paths.some((path) => pathname.startsWith(path))}
          href={href}
          key={name}
          name={name}
        />
      ))}
    </nav>
  );
}
