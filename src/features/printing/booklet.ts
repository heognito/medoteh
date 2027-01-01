/** 紙の片面。左右に 1 ページずつ置く。`right` がなければ、`left` を面いっぱいに置く。 */
export interface Side<Page> {
  readonly left: Page;
  readonly right: Page | null;
}

/**
 * 重ねて折ると順に並ぶように、ページを紙に割り付ける。
 *
 * 紙 1 枚は、表と裏で 4 ページになる。一番外の紙の表には、右に表表紙、左に裏表紙が来る。
 * 裏は、短い辺を軸に返して印刷する前提で並べる。
 * @param front 表表紙
 * @param pages 中のページ。前から順に並べる
 * @param back 裏表紙
 * @param blank 枚数を合わせるために、最後のほうに足すページ
 * @returns 印刷する順の面。表と裏が交互に並ぶ
 */
export function imposeBooklet<Page>(front: Page, pages: readonly Page[], back: Page, blank: Page): Side<Page>[] {
  const sheets = Math.ceil((pages.length + 2) / 4);
  const padding = Array.from({ length: sheets * 4 - pages.length - 2 }, () => blank);
  const ordered = [front, ...pages, ...padding, back];
  return Array.from({ length: sheets }, (_, sheet) => {
    const first = sheet * 2;
    const last = ordered.length - 1 - first;
    return [
      { left: ordered[last]!, right: ordered[first]! },
      { left: ordered[first + 1]!, right: ordered[last - 1]! },
    ];
  }).flat();
}

/** 表紙の後に、ページを前から 2 つずつ並べる。 */
export function arrangeFlat<Page>(front: Page, pages: readonly Page[], blank: Page): Side<Page>[] {
  const sides: Side<Page>[] = [{ left: front, right: null }];
  for (let index = 0; index < pages.length; index += 2) {
    sides.push({ left: pages[index]!, right: pages[index + 1] ?? blank });
  }
  return sides;
}
