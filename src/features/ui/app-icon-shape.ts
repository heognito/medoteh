/**
 * アプリのアイコンの形（ADR-0021）。64 × 64 の枠に描く。
 * 画面の `AppIcon` と、画像を作る scripts/draw-icons.ts の両方が使うので、部品と分けて置く。
 */

/** アイコンの形。見開きの手帳に m を書き、m の真ん中の縦棒をとじ目に重ねる。 */
export interface IconShape {
  /** 左のページ。 */
  readonly left: string;
  /** 右のページ。 */
  readonly right: string;
  /** m の字。線で描く。 */
  readonly letter: string;
  /** m の線の太さ。 */
  readonly letterWidth: number;
}

/** 地の四角の、角の丸み。 */
export const ICON_RADIUS = 14.5;

/** ふつうの形。 */
export const APP_ICON: IconShape = {
  left: "M32 16C25 10.5 15 10 9.5 11A3 3 0 0 0 7 14V46A3 3 0 0 0 10.5 49C17 48 25 48.5 32 54Z",
  right: "M32 16C39 10.5 49 10 54.5 11A3 3 0 0 1 57 14V46A3 3 0 0 1 53.5 49C47 48 39 48.5 32 54Z",
  letter: "M17 39V28a7.5 7.5 0 0 1 15 0V43M32 28a7.5 7.5 0 0 1 15 0V39",
  letterWidth: 5.4,
};

/** ブラウザのタブのように、16px ほどで見せるときの形。潰れないように、手帳の曲線を省き、m を太くする。 */
export const SMALL_APP_ICON: IconShape = {
  left: "M32 9H8a4 4 0 0 0-4 4V51a4 4 0 0 0 4 4H32Z",
  right: "M32 9H56a4 4 0 0 1 4 4V51a4 4 0 0 1-4 4H32Z",
  letter: "M16 45V28a8 8 0 0 1 16 0V45M32 28a8 8 0 0 1 16 0V45",
  letterWidth: 8,
};
