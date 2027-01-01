"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDoubleTap } from "./double-tap.ts";

/** 固定してよい画面の高さ。最小の大きさの画面と、横にしたスマホでは固定しない（ADR-0020）。 */
const TALL_ENOUGH = "(height > 30rem)";

/** 押すと別の働きをする部品。この上のダブルタップでは、画面を送らない。 */
const CONTROLS = "a, button, input, select, textarea, label, summary";

/** 画面を一番上まで送る。動きを減らす設定の端末では、すぐに移す。 */
function scrollToTop() {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
}

/**
 * スクロールしても画面の上に残る部分（R-53b）。画面の最初に置く。ダブルタップすると、画面の一番上に戻る。
 * 見出しだけを固定する画面では、これを直接使わず `PageHeader` を使う。
 *
 * 画面が極めて小さいときと、中身が画面の高さの半分を超えるときは固定せず、内容と一緒に流す。
 * 固定しても流しても占める場所は同じなので、途中で切り替わっても内容の位置は動かない。
 * @param props.className 色や形のクラス。地の色を必ず付ける。付けないと、下を流れる内容が透ける
 * @param props.onCover 固定した部分が隠す高さ（px）が変わったときに呼ばれる。固定していなければ 0 を渡す
 */
export function PinnedHeader({
  children,
  className = "bg-ground pb-2",
  onCover,
}: {
  children: ReactNode;
  className?: string;
  onCover?: (height: number) => void;
}) {
  const header = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const pinned = height > 0;
  const backToTop = useDoubleTap<HTMLDivElement>(
    scrollToTop,
    ({ target }) => !(target instanceof Element && target.closest(CONTROLS)),
  );

  useEffect(() => {
    const element = header.current!;
    const root = document.documentElement;
    const tall = window.matchMedia(TALL_ENOUGH);
    const update = () => {
      const { height } = element.getBoundingClientRect();
      // アドレス欄の出入りで変わらない高さと比べ、スクロールの途中で切り替わらないようにする。
      setHeight(tall.matches && height <= root.clientHeight / 2 ? Math.ceil(height) : 0);
    };
    // 書体が届いたときや、中身が変わったときにも測り直す。
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    onCover?.(height);
    // キーボードで移った欄や、誤りのある欄をブラウザが見せるときに、固定した部分の下に隠さない。
    const { style } = document.documentElement;
    style.scrollPaddingTop = `${height}px`;
    return () => {
      style.scrollPaddingTop = "";
    };
  }, [height, onCover]);

  return (
    <div
      className={`-mx-4 -mt-4 touch-manipulation px-4 pt-4 ${pinned ? "sticky top-0 z-10" : ""} ${className}`}
      data-pinned={pinned}
      onClick={backToTop}
      ref={header}
    >
      {children}
    </div>
  );
}
