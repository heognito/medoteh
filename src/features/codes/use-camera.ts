"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** カメラの状態。`insecure` は安全でない接続、`denied` は許可されないか開けなかったことを表す。 */
export type CameraState =
  { readonly kind: "idle" | "opening" | "active" | "insecure" } | { readonly kind: "denied"; readonly reason: string };

/** 映像の取得を止め、カメラを解放する。 */
function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * カメラを開き、`video` の要素に映像を流す。最初は背面カメラを使い、複数あれば切り替えられる（R-22）。
 * 映像は端末の中だけで使い、送信も保存もしない。画面を離れるか、別のアプリに切り替えると止める。
 * @returns `video` は、開く前から画面に置いておく要素に渡す
 */
export function useCamera() {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  // 許可を待つ間に、やめたか、開き直したかを見分ける番号。
  const attempt = useRef(0);
  const [state, setState] = useState<CameraState>({ kind: "idle" });
  const [cameras, setCameras] = useState<readonly MediaDeviceInfo[]>([]);
  const [selectedId, setSelectedId] = useState("");

  const release = useCallback(() => {
    attempt.current += 1;
    stopStream(stream.current);
    stream.current = null;
  }, []);

  /** カメラを止め、開く前の状態に戻す。 */
  const close = useCallback(() => {
    release();
    setState({ kind: "idle" });
  }, [release]);

  // カメラのランプが点いたままにならないよう、必ず止める。
  useEffect(() => {
    const onHide = () => {
      // 許可を求める表示で画面が隠れる端末もあるので、開いた後だけ止める。
      if (document.hidden && stream.current) close();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      release();
    };
  }, [close, release]);

  /**
   * カメラを開く。
   * @param deviceId 使うカメラ。空なら背面カメラを優先して、ブラウザに選ばせる。
   */
  async function open(deviceId: string) {
    // 安全でない接続では mediaDevices 自体が存在しない（ADR-0016）。
    if (!window.isSecureContext || !navigator.mediaDevices) {
      setState({ kind: "insecure" });
      return;
    }
    // 2 つのカメラを同時に開けない端末があるので、次を開く前に今のカメラを止める。
    release();
    const current = attempt.current;
    setState({ kind: "opening" });
    setSelectedId(deviceId);
    try {
      const opened = await navigator.mediaDevices.getUserMedia({
        video: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "environment" }),
          // 細かい QR も読めるよう、大きな映像を求める。出せない端末では、出せる大きさになる。
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      if (current !== attempt.current || !video.current) {
        // 許可を待つ間に、やめるか、画面を離れていた。
        stopStream(opened);
        return;
      }
      stream.current = opened;
      video.current.srcObject = opened;
      await video.current.play();
      // カメラの名前と ID は、使用を許可された後でなければ取れない。
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (current !== attempt.current) return;
      setCameras(devices.filter((device) => device.kind === "videoinput"));
      setSelectedId(opened.getVideoTracks()[0]?.getSettings().deviceId ?? "");
      setState({ kind: "active" });
    } catch (error) {
      // やめたために失敗したときは、開けなかったと伝えない。
      if (current !== attempt.current) return;
      release();
      // 外されたカメラを選んだままにすると、開き直しても失敗し続ける。
      setSelectedId("");
      setState({ kind: "denied", reason: error instanceof DOMException ? error.name : "Error" });
    }
  }

  return { video, state, cameras, selectedId, open, close };
}
