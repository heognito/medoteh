import { useRef, type MouseEvent } from "react";

/** 2 回目までに待つ時間（ミリ秒）と、2 回が同じ場所とみなす距離（px）。 */
const INTERVAL = 400;
const DISTANCE = 40;

/**
 * 同じ場所を続けて 2 回押したことを見分ける。
 *
 * スマホでは `dblclick` が届かないことがあるので、クリックを 2 回数える。
 * 押す場所には `touch-manipulation` のクラスを付ける。付けないと、画面の拡大として扱われることがある。
 * @param action 2 回押したときの処理
 * @param accepts 数えるクリックか。押せる部品の上など、別の働きのある場所を除くために使う
 * @returns `onClick` に渡す関数
 */
export function useDoubleTap<Target extends HTMLElement>(
  action: () => void,
  accepts: (event: MouseEvent<Target>) => boolean,
): (event: MouseEvent<Target>) => void {
  const first = useRef<{ at: number; x: number; y: number }>(undefined);
  return (event) => {
    const previous = first.current;
    first.current = undefined;
    if (!accepts(event)) return;
    const { timeStamp: at, clientX: x, clientY: y } = event;
    if (previous && at - previous.at <= INTERVAL && Math.hypot(x - previous.x, y - previous.y) <= DISTANCE) action();
    else first.current = { at, x, y };
  };
}
