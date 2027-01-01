"use client";

import { useTranslations } from "next-intl";
import { useId, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDoubleTap } from "./double-tap.ts";
import { Icon } from "./icons.tsx";

/** ダイアログの外の、暗くした部分を押したか。外を押しても、クリックは `dialog` 自身に届く。 */
function isOutside({ target, currentTarget, clientX, clientY }: MouseEvent<HTMLDialogElement>): boolean {
  if (target !== currentTarget) return false;
  const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
  return clientX < left || clientX > right || clientY < top || clientY > bottom;
}

/**
 * 今の画面の上に重ねる画面。描いている間だけ開くので、開いていないときは描かない。
 *
 * フォームの中からも開けるように、`body` の直下に置く。`form` の中に `form` は置けないためである。
 * 外を続けて 2 回押しても閉じる。入力の途中で外に触れただけでは、閉じない。
 * @param props.title 見出し。読み上げの名前にもなる
 * @param props.onClose 閉じるボタン、Esc、外のダブルタップで閉じようとしたときに呼ばれる。呼ばれたら、描くのをやめる
 */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useTranslations("App");
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeByDoubleTap = useDoubleTap(onClose, isOutside);

  // 消える前に閉じると、開いたときに選んでいた場所へ、ブラウザが選択を戻す。
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return createPortal(
    <dialog
      aria-labelledby={titleId}
      className="m-auto touch-manipulation w-[calc(100%-2rem)] max-w-md rounded-panel border border-line bg-ground p-6 text-ink backdrop:touch-manipulation backdrop:bg-black/60"
      onClick={closeByDoubleTap}
      onClose={(event) => {
        // 開発中は React が開き直して確かめるので、もう一度開いた後に前の知らせが届く。
        if (!event.currentTarget.open) onClose();
      }}
      // React の中では元の画面の子なので、止めないと、元の画面のフォームも送信される。
      onSubmit={(event) => event.stopPropagation()}
      ref={dialog}
    >
      <div className="flex flex-col gap-4">
        <h2 className="heading pr-8 text-xl" id={titleId}>
          {title}
        </h2>
        {children}
      </div>
      {/* 開いたときは最初の操作が選ばれるので、閉じるボタンは内容の後に置く。 */}
      <button
        aria-label={t("close")}
        className="absolute top-3 right-3 flex size-12 items-center justify-center"
        onClick={onClose}
        type="button"
      >
        <Icon name="close" />
      </button>
    </dialog>,
    document.body,
  );
}
