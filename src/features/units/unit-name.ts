import { useTranslations } from "next-intl";
import type { MedicationUnit } from "../../contract/unit.ts";

/**
 * 単位の名前を返す関数を作る。共通の単位は画面の言語で、利用者の単位は付けた名前のまま見せる（ADR-0002）。
 */
export function useUnitName() {
  const t = useTranslations("Units.names");
  return ({ code, name }: Pick<MedicationUnit, "code" | "name">): string => (code ? t(code) : (name ?? ""));
}
