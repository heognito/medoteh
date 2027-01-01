/** 記録の種類（ADR-0008）。`visit` は受診、`self_purchase` は受診せずに市販薬を買った自己購入。 */
export const RECORD_KINDS = ["visit", "self_purchase"] as const;

/** 薬の種類。`prescription` は処方薬、`otc` は市販薬。 */
export const MEDICATION_KINDS = ["prescription", "otc"] as const;
