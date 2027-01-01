/** お薬手帳の QR の画像を作る。確認用の環境と、画面のテストで使う。実在する患者の情報は入れない。 */
import { crc32, deflateSync } from "node:zlib";
import { encode } from "uqr";

/** 文字から Shift_JIS のバイト列を引く表。Node.js には読む機能しかないので、すべての並びを読んで作る。 */
const SHIFT_JIS = new Map<string, readonly number[]>();
const decoder = new TextDecoder("shift_jis", { fatal: true });
for (let first = 0; first < 256; first += 1) {
  for (const bytes of [[first], ...Array.from({ length: 189 }, (_, index) => [first, 0x40 + index])]) {
    try {
      const text = decoder.decode(Uint8Array.from(bytes));
      if ([...text].length === 1 && !SHIFT_JIS.has(text)) SHIFT_JIS.set(text, bytes);
    } catch {
      // 文字のない並び。
    }
  }
}

/** JAHIS の行を、QR に入るバイト列にする。 */
export const jahisBytes = (lines: readonly string[]): number[] =>
  [...lines.map((line) => `${line}\r\n`).join("")].flatMap((character) => {
    const bytes = SHIFT_JIS.get(character);
    if (!bytes) throw new Error(`Shift_JIS にない文字: ${character}`);
    return bytes;
  });

/** PNG の 1 区画。 */
function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4);
  const sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
}

/**
 * 中身を QR の PNG 画像にする。
 * @param contents 1 つ以上の QR の中身。横に並べて 1 枚に写す
 * @param scale 1 マスの画素数
 */
export function qrImage(contents: readonly (string | readonly number[])[], scale = 6): Buffer {
  const codes = contents.map((content) => encode(content, { border: 4, ecc: "L" }));
  const height = Math.max(...codes.map(({ size }) => size));
  const rows = Array.from({ length: height }, (_, y) => {
    const cells = codes.flatMap(({ data, size }) => Array.from({ length: size }, (__, x) => (data[y]?.[x] ? 0 : 255)));
    // 行の先頭の 0 は、PNG で「変換なし」を表す。
    return Buffer.from([0, ...cells.flatMap((cell) => Array<number>(scale).fill(cell))]);
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(rows[0]!.length - 1, 0);
  header.writeUInt32BE(height * scale, 4);
  // 8 ビットの灰色。
  header.writeUInt8(8, 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows.flatMap((row) => Array<Buffer>(scale).fill(row))))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
