import { z } from "zod";

/** 記録、薬、端末などの ID。 */
export const idSchema = z.int();

/** 日付（`YYYY-MM-DD`）。利用者のタイムゾーンで読む。 */
export const daySchema = z.iso.date();

/** 時点（UTC の ISO 8601）。 */
export const instantSchema = z.iso.datetime();
