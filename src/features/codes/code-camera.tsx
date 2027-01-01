"use client";

import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef } from "react";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import { NOTICE } from "../ui/styles.ts";
import { CameraSelect } from "./camera-select.tsx";
import { useCamera } from "./use-camera.ts";

/** 1 コマを読み終えてから、次を読むまでの時間（ミリ秒）。続けて読むと、端末が熱くなる。 */
const INTERVAL = 150;

/** 映像の今の 1 コマの画素を取り出す。まだ映っていなければ `null`。 */
function frameOf(video: HTMLVideoElement, canvas: HTMLCanvasElement): ImageData | null {
  const { videoWidth: width, videoHeight: height } = video;
  if (video.readyState < video.HAVE_CURRENT_DATA || width === 0) return null;
  // 大きさを代入すると中身が消えて作り直しになるので、変わったときだけにする。
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(video, 0, 0);
  return context.getImageData(0, 0, width, height);
}

/**
 * カメラで QR を読む。シャッターを押さなくても、映ったものから順に読む（R-22）。
 * 映像は端末の中だけで読み、送信も保存もしない（S-24）。
 * @param props.onOpen カメラを開く前に呼ぶ
 * @param props.onFrame 1 コマごとに呼ぶ。読み終えて、カメラを止めてよければ `true` を返す
 */
export function CodeCamera({
  primary,
  disabled,
  onOpen,
  onFrame,
}: {
  primary: boolean;
  disabled: boolean;
  onOpen: () => void;
  onFrame: (pixels: ImageData) => Promise<boolean>;
}) {
  const t = useTranslations("Codes");
  const camera = useTranslations("Camera");
  const { video, state, close, ...rest } = useCamera();
  const canvas = useRef<HTMLCanvasElement>(null);
  const isOpen = state.kind === "opening" || state.kind === "active";

  const readFrame = useEffectEvent(async () => {
    canvas.current ??= document.createElement("canvas");
    const pixels = video.current && frameOf(video.current, canvas.current);
    return pixels ? onFrame(pixels) : false;
  });

  useEffect(() => {
    if (state.kind !== "active") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isStopped = false;
    // 前のコマを読み終えてから次へ進む。遅い端末でも、読むのを待つコマがたまらない。
    const next = async () => {
      const isDone = await readFrame();
      if (isStopped) return;
      if (isDone) close();
      else timer = setTimeout(next, INTERVAL);
    };
    void next();
    return () => {
      isStopped = true;
      clearTimeout(timer);
    };
  }, [state.kind, close]);

  return (
    <div className="flex flex-col gap-3">
      {(state.kind === "insecure" || state.kind === "denied") && (
        <p className={NOTICE} role="alert">
          {state.kind === "denied" ? camera("denied", { reason: state.reason }) : camera("insecure")}
          <br />
          {t("cameraUnavailable")}
        </p>
      )}
      {isOpen && <p role="status">{t(state.kind === "opening" ? "cameraOpening" : "cameraHelp")}</p>}
      {/* 開く前から置いておかないと、映像を流す相手がない。iPhone は playsInline がないと全画面になる。 */}
      <video
        aria-label={camera("preview")}
        className="max-h-[60dvh] w-full rounded-panel bg-field object-cover"
        hidden={!isOpen}
        muted
        playsInline
        ref={video}
      />
      {isOpen ? (
        <>
          <Button onClick={close}>{t("cameraStop")}</Button>
          <CameraSelect camera={{ state, close, ...rest }} />
        </>
      ) : (
        <Button
          disabled={disabled}
          onClick={() => {
            onOpen();
            void rest.open(rest.selectedId);
          }}
          primary={primary}
        >
          <Icon name="code" />
          {t("camera")}
        </Button>
      )}
    </div>
  );
}
