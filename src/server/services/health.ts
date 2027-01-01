import { sql } from "drizzle-orm";
import type { Health } from "../../contract/health.ts";
import { getDatabase } from "../db/client.ts";

/**
 * アプリが要求に応えられる状態かを調べる。
 * @returns DB を読めれば `ok`、読めなければ `error`。例外は投げない。
 */
export function checkHealth(): Health {
  try {
    getDatabase().get(sql`select 1`);
    return { status: "ok" };
  } catch (error) {
    // 応答には原因を含めない。この API はログインなしで呼べるため、内部の情報を渡さない。
    console.error("DB の状態を確認できない:", error);
    return { status: "error" };
  }
}
