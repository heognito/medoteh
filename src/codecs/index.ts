import type { MedicationCodeCodec } from "./codec.ts";
import { jahisCodec } from "./jahis/codec.ts";

/** 対応している規格。先に書いたものから調べる。 */
const CODECS: readonly MedicationCodeCodec[] = [jahisCodec];

/**
 * 保存した原文の規格を、識別子から探す。
 * @throws 一覧にないとき。識別子は変えないので、起きれば不具合である
 */
export function codecOf(id: string): MedicationCodeCodec {
  const codec = CODECS.find((one) => one.id === id);
  if (!codec) throw new Error(`知らない規格: ${id}`);
  return codec;
}

/** データを扱える規格を探す。どれでもなければ `undefined`（例: 薬局の Web サイトの QR）。 */
export const findCodec = (payload: Uint8Array): MedicationCodeCodec | undefined =>
  CODECS.find((codec) => codec.detect(payload));
