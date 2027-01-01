import { APP_ICON, ICON_RADIUS } from "./app-icon-shape.ts";

/**
 * アプリのアイコン。色はテーマに合わせて変わる（R-53g）。
 * 隣に必ずアプリの名前か題名を置くので、読み上げからは外す。
 * @param props.className 大きさのクラス
 */
export function AppIcon({ className }: { className: string }) {
  return (
    <svg aria-hidden className={`shrink-0 ${className}`} viewBox="0 0 64 64">
      <rect className="fill-icon-ground" height="64" rx={ICON_RADIUS} width="64" />
      <path className="fill-icon-left" d={APP_ICON.left} />
      <path className="fill-icon-right" d={APP_ICON.right} />
      <path
        className="fill-none stroke-icon-letter"
        d={APP_ICON.letter}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={APP_ICON.letterWidth}
      />
    </svg>
  );
}
