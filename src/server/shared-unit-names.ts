import { UNIT_CODES, type UnitCode } from "../domain/unit.ts";
import { MESSAGES } from "./messages.ts";

/**
 * 共通の単位の名前から、コードを引く表（ADR-0002）。用意したすべての言語の名前を入れる。
 * 名前で書かれた単位を共通のものに結び付けることと、同じ名前の単位を足させないことに使う。
 */
const CODES: ReadonlyMap<string, UnitCode> = new Map(
  Object.values(MESSAGES).flatMap(({ Units: { names } }) => UNIT_CODES.map((code) => [names[code], code] as const)),
);

/** 共通の単位の名前なら、そのコードを返す。 */
export const sharedUnitCodeOf = (name: string): UnitCode | undefined => CODES.get(name);
