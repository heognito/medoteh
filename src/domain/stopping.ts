/** 服用をやめた理由（R-17）。 */
export const STOP_REASONS = ["switched", "doctor", "recovered", "other"] as const;

/** {@link STOP_REASONS} の値の型。 */
export type StopReason = (typeof STOP_REASONS)[number];

/** 同じ薬かを比べるための名前。全角と半角、大文字と小文字、空白の違いを無視する。規格（`10mg` など）の違う薬は、別の薬とする。 */
export const medicationNameKey = (name: string): string => name.normalize("NFKC").toLowerCase().replaceAll(/\s/g, "");
