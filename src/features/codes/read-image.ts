import { ApiError } from "../api.ts";
import type { CodeSymbol } from "./code-set.ts";

/** 読む画像の、長い辺の上限。iPhone の canvas が扱える大きさ（約 1,670 万画素）に収める。 */
const MAX_SIDE = 4096;

/** QR を読む部品を用意する。約 1 MB あるので、画像を選ぶまで読み込まない。 */
async function loadReader() {
  const { prepareZXingModule, readBarcodes, ZXING_WASM_VERSION } = await import("zxing-wasm/reader");
  await prepareZXingModule({
    // 初期設定では外部の CDN から読み込む。必ずアプリ自身のものを使う（ADR-0010）。
    overrides: { locateFile: (name: string) => `/zxing/${name}?v=${ZXING_WASM_VERSION}` },
    fireImmediately: true,
  });
  return readBarcodes;
}

/** 画像の画素を取り出す。大きすぎる画像は縮める。 */
async function pixelsOf(image: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(image).catch(() => {
    throw new ApiError("unreadable_image");
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d")!;
  // 透明な部分は黒になり、黒い QR が見えなくなるので、白い紙の上に置く。
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * 画素に写ったすべての QR の中身を読む。
 * 文字コードの解釈はサーバーが行うので、バイト列を変えずに返す。
 * @returns お薬手帳ではない QR も含む。なければ空
 * @throws {ApiError} 読む部品を取得できなければ `network`
 */
export async function readPixels(pixels: ImageData): Promise<CodeSymbol[]> {
  const readBarcodes = await loadReader().catch(() => {
    throw new ApiError("network");
  });
  const results = await readBarcodes(pixels, { formats: ["QRCode"], tryHarder: true, maxNumberOfSymbols: 16 });
  return results.flatMap(({ bytes, sequenceSize, sequenceIndex, sequenceId }): CodeSymbol[] => {
    const content = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
    if (sequenceSize < 2) return [{ content, link: null }];
    // 範囲の外の番号を数えると、足りない部分があるまま揃ったことになる。
    if (sequenceIndex < 0 || sequenceIndex >= sequenceSize) return [];
    return [{ content, link: { id: sequenceId, total: sequenceSize, index: sequenceIndex } }];
  });
}

/**
 * 画像に写ったすべての QR の中身を読む。端末の中だけで読み、画像は送らない（S-24）。
 * @throws {ApiError} 開けない画像なら `unreadable_image`、QR がなければ `unknown_code`、
 *   読む部品を取得できなければ `network`
 */
export async function readImage(image: Blob): Promise<CodeSymbol[]> {
  const symbols = await readPixels(await pixelsOf(image));
  if (symbols.length === 0) throw new ApiError("unknown_code");
  return symbols;
}
