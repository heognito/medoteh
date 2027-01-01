import type { CodeProgress, CodeReading } from "../../contract/code.ts";
import { ApiError, errorCodeOf } from "../api.ts";

/** 画像か映像から読んだ、QR 1 つ。 */
export interface CodeSymbol {
  /** 中身。文字コードを変えないよう、バイト列を 1 バイト 1 文字の文字列で持つ。 */
  readonly content: string;
  /** コード連結で分かれた QR なら、その位置。`index` は 0 から数える。 */
  readonly link: { readonly id: string; readonly total: number; readonly index: number } | null;
}

/** コード連結で分かれた QR の、読み終えた部分。揃うまでサーバーへ送らない。 */
interface LinkedCodes {
  readonly key: string;
  readonly total: number;
  readonly contents: ReadonlyMap<number, string>;
}

/** これまでに読んだ QR。画面を離れると消える。 */
export interface CodeSet {
  /** サーバーへ送った中身（Base64）。 */
  readonly codes: readonly string[];
  /** 取り込んだ QR。もう 1 度写っても、読み直さない。 */
  readonly known: ReadonlySet<string>;
  readonly linked: LinkedCodes | null;
  /** 規格の機能で分かれた QR の状況。サーバーが数える。 */
  readonly divided: CodeProgress | null;
}

/** まだ何も読んでいない状態。 */
export const EMPTY_CODE_SET: CodeSet = { codes: [], known: new Set(), linked: null, divided: null };

/** 分かれた QR の状況。QR の連結と規格の分割の両方が使われていれば、2 つになる。 */
export function progressOf({ linked, divided }: CodeSet): CodeProgress[] {
  const read = linked && [...linked.contents.keys()].map((index) => index + 1).sort((a, b) => a - b);
  return [...(divided ? [divided] : []), ...(linked && read ? [{ total: linked.total, read }] : [])];
}

/** QR を見分ける値。 */
export const keyOf = ({ content, link }: CodeSymbol) => JSON.stringify([link, content]);
const linkKeyOf = ({ link }: CodeSymbol) => link && JSON.stringify([link.id, link.total]);

/**
 * コード連結で分かれた QR をつなぐ。順番に関係なく受け取る（R-23）。
 * @returns 揃った中身、まだ揃っていない組、読んでいる途中の組とは別なので使わなかった QR
 */
function link(current: LinkedCodes | null, symbols: readonly CodeSymbol[]) {
  let linked = current;
  const rejected: CodeSymbol[] = [];
  const contents: string[] = [];
  // 1 枚に 2 組が写っていても混ざらないよう、組ごとに、途中のものから順につなぐ。
  const sets = [...Map.groupBy(symbols, linkKeyOf)].sort(
    ([a], [b]) => Number(b === current?.key) - Number(a === current?.key),
  );
  for (const [key, set] of sets) {
    for (const symbol of set) {
      const { content, link } = symbol;
      if (key === null || !link) {
        contents.push(content);
        continue;
      }
      const before = linked?.contents.get(link.index);
      if ((linked && linked.key !== key) || (before !== undefined && before !== content)) {
        rejected.push(symbol);
        continue;
      }
      linked = { key, total: link.total, contents: new Map(linked?.contents).set(link.index, content) };
      if (linked.contents.size < link.total) continue;
      contents.push(Array.from({ length: link.total }, (_, index) => linked!.contents.get(index)).join(""));
      linked = null;
    }
  }
  return { contents, linked, rejected };
}

/**
 * 読んだ QR を足す。別の組の QR は足さず、これまでに読んだ分を守る。
 * @param set これまでに読んだもの。書き換えない
 * @param interpret サーバーに中身を読ませる関数
 * @returns 足した後のもの。すべて揃っていれば `reading` に記録が入る
 * @throws {ApiError} お薬手帳の QR でなければ `unknown_code`、別の組なら `mixed_codes`、
 *   すべてもう読んだものなら `repeated_code`。ほかに、`interpret` と同じもの
 */
export async function addSymbols(
  set: CodeSet,
  symbols: readonly CodeSymbol[],
  interpret: (codes: string[]) => Promise<CodeReading>,
): Promise<{ set: CodeSet; reading: CodeReading | null }> {
  const fresh = symbols.filter((symbol) => !set.known.has(keyOf(symbol)));
  if (fresh.length === 0) throw new ApiError("repeated_code");
  const { contents, linked, rejected } = link(set.linked, fresh);
  const known = new Set([...set.known, ...fresh.filter((symbol) => !rejected.includes(symbol)).map(keyOf)]);
  const hasLinked = linked !== null && linked !== set.linked;
  if (contents.length === 0) {
    if (rejected.length > 0) throw new ApiError("mixed_codes");
    return { set: { ...set, known, linked }, reading: null };
  }

  const codes = [...new Set([...set.codes, ...contents.map((content) => btoa(content))])];
  let reading: CodeReading;
  try {
    reading = await interpret(codes);
  } catch (error) {
    // お薬手帳ではない QR と一緒に写っていても、連結の一部は読めている。
    if (errorCodeOf(error) !== "unknown_code" || !hasLinked) throw error;
    return { set: { ...set, known, linked }, reading: null };
  }
  const { progress } = reading;
  if (!progress) {
    // 揃っていない組があるのに記録が読めたのは、別の QR だからである。
    if (linked) throw new ApiError("mixed_codes");
    return { set: { ...set, codes, known, linked }, reading };
  }
  // 状況が進まないのは、お薬手帳ではない QR だけを読んだときである。送る数に上限があるので、残さない。
  if (progress.read.length === set.divided?.read.length && !hasLinked) throw new ApiError("unknown_code");
  return { set: { codes, known, linked, divided: progress }, reading: null };
}
