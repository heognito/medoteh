import { readFileSync } from "node:fs";
import path from "node:path";
import type { Display } from "../../domain/display.ts";

/** メールの中で、アイコンを指す名前。1 通に 1 つしか入れないので、どのメールでも同じにする。 */
export const ICON_ID = "icon@medoteh";

/** メールに入れる画像のフォルダー。scripts/draw-icons.ts が作る。 */
const FOLDER = path.join(process.cwd(), "public/icons");

/**
 * メールに入れるアイコンを読む（ADR-0021）。
 * @param display 受け取る人の見た目。「端末と同じ」なら、明るいほうを使う。メールを開く端末の明るさは分からない
 * @returns PNG の中身
 */
export const readMailIcon = ({ theme, appearance }: Pick<Display, "theme" | "appearance">): Buffer =>
  readFileSync(path.join(FOLDER, `${theme}-mail-${appearance === "dark" ? "dark" : "light"}.png`));
