import type { z } from "zod";

/** 1 つの操作の説明。 */
export interface Operation {
  readonly summary: string;
  /** 入力の定義。なければ本文を受け取らない。 */
  readonly input?: z.ZodType;
  /** 成功したときの応答。`null` は本文がないこと（204）を表す。 */
  readonly output: z.ZodType | null;
  /** 成功したときのステータス。省略すると 200。本文がなければ 204。 */
  readonly status?: number;
}

/** パスとメソッドごとの操作。定義は `src/contract/` が export したものだけを使う。 */
export type Routes = Readonly<Record<string, Readonly<Record<string, Operation>>>>;
