import type { ServerStatus } from "../contract/account.ts";

/** `server.ts` と、Next.js がビルドした API の間で値を渡すための置き場所。 */
const holder = globalThis as typeof globalThis & { medotehTlsStatus?: ServerStatus };

/** 使っている証明書の状態を覚える。 */
export function setTlsStatus(status: ServerStatus): void {
  holder.medotehTlsStatus = status;
}

/** 使っている証明書の状態を返す。HTTPS を提供していなければ `none` になる。 */
export function getTlsStatus(): ServerStatus {
  return holder.medotehTlsStatus ?? { certificate: "none", expiresAt: null, warnings: [] };
}
