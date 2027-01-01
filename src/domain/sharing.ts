/** 共有で権限を分ける項目（docs/architecture/security-and-sharing.md）。`schedule` は服薬の予定と記録を表す。 */
export const SHARE_ITEMS = ["content", "conditions", "payments", "schedule", "stock", "note"] as const;

/** {@link SHARE_ITEMS} の 1 つ。 */
export type ShareItem = (typeof SHARE_ITEMS)[number];

/** 共有で許可できる強さ。許可しない項目は、行を持たない。 */
export const SHARE_LEVELS = ["view", "edit"] as const;

/**
 * 共有の相手が、薬の時刻と残量の知らせをメールで受け取ることを、持ち主がどこまで許すか（R-35c）。
 * - `without_names`: 薬の名前を伏せ、数だけを載せる
 * - `with_names`: 相手が望めば、薬の名前も載せる
 */
export const SHARE_MAILS = ["none", "without_names", "with_names"] as const;

/** {@link SHARE_MAILS} の 1 つ。 */
export type ShareMail = (typeof SHARE_MAILS)[number];

/** 項目ごとに選べる権限。右ほど広い。 */
export type ShareChoice = "none" | (typeof SHARE_LEVELS)[number];

/** 処方の内容と同じ画面で直す項目。内容を編集できない人には、編集を許可できない。 */
const EDITED_TOGETHER = ["conditions", "payments", "note"] as const satisfies readonly ShareItem[];

/** 項目ごとの権限。処方の内容は、必ず見せる。 */
export type ShareChoices = Readonly<Record<Exclude<ShareItem, "content">, ShareChoice>> & {
  readonly content: (typeof SHARE_LEVELS)[number];
};

/**
 * 処方の内容の権限から、ほかの項目で選べる権限を決める（ADR-0018）。
 * 用法を組み立てるには、持ち主が飲む時刻が要る。このため、内容の編集を許すときは、予定も見せる。
 */
export function usableChoices(
  content: ShareChoices["content"],
  item: Exclude<ShareItem, "content">,
): readonly ShareChoice[] {
  if (content === "edit") return item === "schedule" ? ["view", "edit"] : ["none", "view", "edit"];
  return EDITED_TOGETHER.some((together) => together === item) ? ["none", "view"] : ["none", "view", "edit"];
}

/** 処方の内容のほかの項目。 */
export const OPTIONAL_ITEMS = SHARE_ITEMS.filter((item) => item !== "content");

/** 権限の組み合わせが使えるか。 */
export const isUsableCombination = (permissions: ShareChoices): boolean =>
  OPTIONAL_ITEMS.every((item) => usableChoices(permissions.content, item).includes(permissions[item]));

/** 薬の知らせを許せるか。時刻と残量を知らせるので、服薬の予定を見せない相手には許せない（R-35c）。 */
export const canAllowMail = (permissions: ShareChoices): boolean => permissions.schedule !== "none";

/** 処方の内容の権限を変え、選べなくなったほかの項目を、選べる中で最も近いもの（見せるだけ）に直す。 */
export function withContent(permissions: ShareChoices, content: ShareChoices["content"]): ShareChoices {
  const fitted = OPTIONAL_ITEMS.map((item) => {
    const usable = usableChoices(content, item);
    return [item, usable.includes(permissions[item]) ? permissions[item] : "view"];
  });
  return { ...permissions, ...Object.fromEntries(fitted), content };
}
