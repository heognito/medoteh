import type { ReactNode } from "react";

/** 色の付いたアイコン 1 つの絵。48 × 48 の枠に描く。 */
export interface Drawing {
  /** 塗る形。色と線は src/app/icons.css のクラスでテーマごとに決める。 */
  readonly shape: ReactNode;
  /** 形の上に描く線。顔を描くテーマでは、顔と重なるので出さない。 */
  readonly detail?: string;
  /** 形の外に描く線。どのテーマでも出す。 */
  readonly rim?: string;
  /** 顔の中心。顔を描くのは「こんぺいとう」だけ。形が小さく、顔が入らないものにはない。 */
  readonly face?: readonly [x: number, y: number];
}

/**
 * 色の付いたアイコンを描く。意味は隣の文字か `aria-label` で伝えるので、読み上げからは外す。
 * @param props.name アイコンの種類。`icons.css` で、種類ごとの色を選ぶのに使う
 * @param props.className 大きさのクラス
 */
export function ColorIcon({
  name,
  drawing: { shape, detail, rim, face },
  className = "size-8",
}: {
  name: string;
  drawing: Drawing;
  className?: string;
}) {
  return (
    <svg aria-hidden className={`color-icon shrink-0 ${className}`} data-icon={name} viewBox="0 0 48 48">
      {shape}
      {rim && <path className="icon-rim" d={rim} />}
      {detail && <path className={face ? "icon-detail icon-under-face" : "icon-detail"} d={detail} />}
      {face && (
        <g className="icon-face" transform={`translate(${face[0]} ${face[1]}) scale(.95)`}>
          <circle cx="-5" cy="0" r="1.9" />
          <circle cx="5" cy="0" r="1.9" />
          <path d="M-2.5 2.5q2.5 3 5 0" />
        </g>
      )}
    </svg>
  );
}
