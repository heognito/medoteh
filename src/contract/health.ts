import { z } from "zod";

/** `GET /api/v1/health` の応答。 */
export const healthSchema = z.object({
  /** `ok` なら DB まで使える。`error` のときの HTTP ステータスは 503 とする。 */
  status: z.enum(["ok", "error"]),
});

/** {@link healthSchema} の型。 */
export type Health = z.infer<typeof healthSchema>;
