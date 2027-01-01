import type { ReactNode } from "react";
import { SessionGate } from "../../features/account/session-gate.tsx";

/** ログインが必要な画面に共通の枠。 */
export default function RecordsLayout({ children }: { children: ReactNode }) {
  return <SessionGate>{children}</SessionGate>;
}
