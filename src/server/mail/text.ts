import { createTranslator } from "next-intl";
import type { AUDIT_ACTIONS } from "../../contract/account.ts";
import { formatAmount } from "../../domain/amount.ts";
import type { Display } from "../../domain/display.ts";
import type { Locale } from "../../domain/locale.ts";
import type { UnitCode } from "../../domain/unit.ts";
import { MESSAGES } from "../messages.ts";
import { renderHtml, type MailItem } from "./html.ts";
import { readMailIcon } from "./icon.ts";
import type { MailMessage } from "./send.ts";

/** メールの文を作るのに使う、利用者の設定。 */
export interface MailReader {
  readonly locale: Locale;
  readonly timeZone: string;
  readonly theme: Display["theme"];
  readonly appearance: Display["appearance"];
}

/** メールに載せる薬。 */
export interface MailMedication {
  readonly name: string;
  /** 共通の単位ではコード、利用者が足した単位では名前だけがある。 */
  readonly unit: { readonly code: UnitCode | null; readonly name: string | null };
  /** 名前を伏せ、数だけを書くか（S-31）。 */
  readonly hidden: boolean;
}

/** 薬を知らせる、ほかの人の手帳。 */
export interface MailedHandbook {
  /** 受け取る人が付けた表示名か、持ち主のログイン名。 */
  readonly name: string;
  /** 持ち主のタイムゾーン。時刻は、画面と同じく、持ち主のいる場所の時計で書く（ADR-0018）。 */
  readonly timeZone: string;
}

/** 名前を 1 行に直す。件名に入れるので、改行などの制御文字を残さない（S-32）。 */
const oneLine = (name: string): string => name.replaceAll(/\p{Cc}+/gu, " ");

/** 名前を伏せた薬の、数だけの項目。すべての薬を伏せるときは使わない。 */
function hiddenEntries(t: Translator, medicines: readonly MailMedication[]): Entry[] {
  const count = medicines.filter(({ hidden }) => hidden).length;
  if (count === 0) return [];
  const title = t("Mail.hiddenRest", { count });
  return [{ title, line: t("Mail.item", { text: title }) }];
}

/** 受け取る人の言語とタイムゾーンで、文言を作る関数を返す。 */
const translatorOf = ({ locale, timeZone }: MailReader) =>
  createTranslator({ locale, timeZone, messages: MESSAGES[locale] });

/** {@link translatorOf} が返す関数。 */
type Translator = ReturnType<typeof translatorOf>;

/** ただの文字の本文でも使う、メールの 1 項目。 */
interface Entry extends MailItem {
  /** ただの文字の本文での 1 行。 */
  readonly line: string;
}

/** ただの文字と HTML の、両方の本文を作る。内容は同じにする。 */
function messageOf(
  reader: MailReader,
  t: Translator,
  { subject, intro, items = [], advice }: { subject: string; intro: string[]; items?: Entry[]; advice?: string },
): MailMessage {
  const footer = t("Mail.footer");
  const blocks = [...intro, items.map(({ line }) => line).join("\n"), advice, footer].filter(Boolean);
  const { locale, theme, appearance } = reader;
  const brand = t("App.title");
  return {
    subject,
    text: `${blocks.join("\n\n")}\n`,
    html: renderHtml({
      locale,
      theme,
      appearance,
      brand,
      heading: subject,
      intro,
      items,
      footer,
      ...(advice && { advice }),
    }),
    icon: readMailIcon(reader),
  };
}

/** 量に単位を付ける。 */
const withUnit = (t: Translator, amount: string, { code, name }: MailMedication["unit"]): string =>
  t("Mail.amount", { amount, unit: code ? t(`Units.names.${code}`) : (name ?? "") });

/** テストメールを作る。 */
export function composeTest(reader: MailReader): MailMessage {
  const t = translatorOf(reader);
  return messageOf(reader, t, { subject: t("Mail.test.subject"), intro: [t("Mail.test.body")] });
}

/**
 * 服薬の時刻の知らせを作る。件名には薬の名前を入れない（S-31）。
 * @param at 予定の時刻
 * @param doses その時刻の薬。`waiting` は、前の回と近すぎて、飲むかを確かめる回（ADR-0015）
 * @param handbook ほかの人の手帳なら、誰のものか。自分の薬とは別の 1 通にする（ADR-0019）
 */
export function composeDoses(
  reader: MailReader,
  at: Date,
  doses: readonly (MailMedication & { readonly amount: string | null; readonly waiting: boolean })[],
  handbook: MailedHandbook | null,
): MailMessage {
  const t = translatorOf(handbook ? { ...reader, timeZone: handbook.timeZone } : reader);
  const name = handbook && oneLine(handbook.name);
  const subject = name === null ? t("Mail.doses.subject", { at }) : t("Mail.doses.sharedSubject", { at, name });
  const intro = [name === null ? t("Mail.doses.intro", { at }) : t("Mail.doses.sharedIntro", { at, name })];
  // 受け取る人の時計と違うので、読み違えないように断る。
  if (name !== null && handbook?.timeZone !== reader.timeZone) intro.push(t("Mail.doses.elsewhere", { name }));
  const shown = doses.filter(({ hidden }) => !hidden);
  if (shown.length === 0) {
    const count = doses.length;
    const hidden = name === null ? t("Mail.doses.hidden", { count }) : t("Mail.doses.sharedHidden", { count, name });
    return messageOf(reader, t, { subject, intro: [...intro, hidden] });
  }
  const items = shown.map(({ name, unit, amount, waiting }): Entry => {
    const value = amount === null ? null : withUnit(t, amount, unit);
    const text = value === null ? name : t("Mail.medicine", { name, amount: value });
    const note = t("Mail.doses.waiting");
    return {
      title: name,
      ...(value !== null && { value }),
      ...(waiting && { note }),
      line: t("Mail.item", { text: waiting ? t("Mail.noted", { text, note }) : text }),
    };
  });
  return messageOf(reader, t, { subject, intro, items: [...items, ...hiddenEntries(t, doses)] });
}

/**
 * 残量が少ないことの知らせを作る。件名には薬の名前を入れない（S-31）。
 * @param medicines 薬と、残量（10 万倍した整数）、残りの日数
 * @param handbook ほかの人の手帳なら、誰のものか
 */
export function composeLowStock(
  reader: MailReader,
  medicines: readonly (MailMedication & { readonly amount: number; readonly daysLeft: number })[],
  handbook: MailedHandbook | null,
): MailMessage {
  const t = translatorOf(reader);
  const name = handbook && oneLine(handbook.name);
  const subject = name === null ? t("Mail.lowStock.subject") : t("Mail.lowStock.sharedSubject", { name });
  const advice = t("Mail.lowStock.advice");
  const shown = medicines.filter(({ hidden }) => !hidden);
  if (shown.length === 0) {
    const count = medicines.length;
    const hidden =
      name === null ? t("Mail.lowStock.hidden", { count }) : t("Mail.lowStock.sharedHidden", { count, name });
    return messageOf(reader, t, { subject, intro: [hidden], advice });
  }
  const items = shown.map(({ name, unit, amount, daysLeft }): Entry => {
    const value = t("Mail.lowStock.left", { amount: withUnit(t, formatAmount(amount), unit) });
    const note = t("Stock.daysLeft", { count: daysLeft });
    const text = t("Mail.noted", { text: t("Mail.medicine", { name, amount: value }), note });
    return { title: name, value, note, line: t("Mail.item", { text }) };
  });
  const intro = [name === null ? t("Mail.lowStock.intro") : t("Mail.lowStock.sharedIntro", { name })];
  return messageOf(reader, t, { subject, intro, items: [...items, ...hiddenEntries(t, medicines)], advice });
}

/**
 * 受けていた薬の知らせが止まったことを伝える（ADR-0019）。
 * @param names 止まった手帳の、持ち主の表示名かログイン名
 */
export function composeShareStopped(reader: MailReader, names: readonly string[]): MailMessage {
  const t = translatorOf(reader);
  const items = names.map((name): Entry => {
    const title = t("Sharing.of", { name: oneLine(name) });
    return { title, line: t("Mail.item", { text: title }) };
  });
  return messageOf(reader, t, {
    subject: t("Mail.shareStopped.subject"),
    intro: [t("Mail.shareStopped.intro")],
    items,
    advice: t("Mail.shareStopped.advice"),
  });
}

/** 操作の知らせに載せる、履歴の 1 行。 */
interface MailedAction {
  readonly at: Date;
  readonly action: (typeof AUDIT_ACTIONS)[number];
  /** 本人ではない人（管理者）が行った操作か。 */
  readonly byOther: boolean;
  readonly device: string;
  readonly address: string;
}

/** ログインと、認証や権限の変更の知らせを作る（S-12）。 */
export function composeAccount(reader: MailReader, entries: readonly MailedAction[]): MailMessage {
  const t = translatorOf(reader);
  const items = entries.map(({ at, action, byOther, device, address }): Entry => {
    const name = t(`Account.actions.${action}`);
    const title = byOther ? t("Mail.account.byOther", { action: name }) : name;
    const date = t("Mail.account.at", { at });
    const origin = [device, address].filter(Boolean);
    return {
      title,
      note: [date, ...origin].join(" / "),
      line: t("Mail.item", { text: [`${date} ${title}`, ...origin].join(" / ") }),
    };
  });
  return messageOf(reader, t, {
    subject: t("Mail.account.subject"),
    intro: [t("Mail.account.intro")],
    items,
    advice: t("Mail.account.advice"),
  });
}
