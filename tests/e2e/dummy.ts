import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import type { AiFailure, AiSettings, AiSuggestion } from "../../src/contract/ai.ts";
import type { MailFailure, NotificationSettings } from "../../src/contract/notification.ts";
import type { CodeOriginal, CodeRecord } from "../../src/contract/code.ts";
import type { Handbook, MailStop } from "../../src/contract/share.ts";
import type { ShareItem } from "../../src/domain/sharing.ts";

/** ダミーバックエンドを直接操作するときの URL。playwright.config.ts のポートと合わせる。 */
const DUMMY = "http://127.0.0.1:3101";

/** テストから変えられる状態。項目は dummy_backend/main.py の `State` と合わせる。 */
interface DummyState {
  /** ほかの人の手帳の、持ち主の生活の時刻。自分の時刻との違いだけを書く。 */
  readonly shared_times?: Record<string, string>;
  readonly session?: "setup" | "anonymous" | "authenticated";
  readonly is_admin?: boolean;
  readonly password_was_reset?: boolean;
  readonly must_change_password?: boolean;
  readonly needs_recovery_code?: boolean;
  readonly recovery_code_required?: boolean;
  readonly verified?: boolean;
  readonly totp_enabled?: boolean;
  readonly passkey_domain?: string | null;
  readonly display?: { readonly theme: string; readonly appearance: string; readonly accountLayout: string };
  readonly time_zone?: { readonly name: string; readonly auto: boolean; readonly previous: string | null };
  readonly times_moved?: boolean;
  readonly holder?: { readonly name: string | null };
  readonly code_records?: readonly CodeRecord[];
  readonly original?: CodeOriginal;
  readonly ai?: AiSettings;
  readonly ai_failure?: AiFailure | null;
  readonly ai_answers?: readonly (Partial<AiSuggestion> | null)[];
  readonly notifications?: NotificationSettings;
  readonly mail_failure?: MailFailure | null;
  readonly mail_stops?: readonly MailStop[];
  readonly certificate?: "provided" | "self_signed" | "none";
}

/** すべての設定を 1 つの画面に並べる見せ方。設定をまとめて確かめるテストで使う（R-53c）。 */
export const SINGLE_ACCOUNT = { theme: "asayake", appearance: "system", accountLayout: "single" } as const;

/** ダミーの状態を変える。 */
export async function setDummy(request: APIRequestContext, state: DummyState): Promise<void> {
  await request.patch(`${DUMMY}/__test__/state`, { data: state });
}

/** ダミーが最後に受け取った QR の中身（Base64）。 */
export const receivedCodes = async (request: APIRequestContext): Promise<string[]> =>
  (await request.get(`${DUMMY}/__test__/codes`)).json();

/** ダミーが最後に受け取った、AI の接続先。 */
export const receivedAi = async (request: APIRequestContext): Promise<Record<string, unknown>> =>
  (await request.get(`${DUMMY}/__test__/ai`)).json();

/** ダミーが最後に受け取った、メールサーバーの設定。 */
export const receivedSmtp = async (request: APIRequestContext): Promise<Record<string, unknown>> =>
  (await request.get(`${DUMMY}/__test__/smtp`)).json();

/** ダミーが AI の候補を求められた、薬の番号。 */
export const askedMedications = async (request: APIRequestContext): Promise<number[]> =>
  (await request.get(`${DUMMY}/__test__/asked-medications`)).json();

/** 接続チェックに合格し、ON にしてある、認証のない Ollama の設定。 */
export const ACTIVE_AI = {
  enabled: true,
  access: "server",
  connection: {
    service: "ollama",
    baseUrl: "https://ai.example",
    model: "sample",
    organization: null,
    project: null,
    timeoutSeconds: 60,
    hasApiKey: false,
  },
  check: { at: "2026-04-01T00:00:00.000Z", failure: null },
} as const satisfies AiSettings;

/** メールサーバーと宛先があり、ON にしてある通知の設定。 */
export const ACTIVE_NOTIFICATIONS = {
  enabled: true,
  address: "me@mail.test",
  doses: true,
  lowStock: true,
  lowStockDays: 3,
  hideNames: false,
  smtp: {
    host: "mail.test",
    port: 465,
    security: "tls",
    userName: "me",
    sender: "me@mail.test",
    hasPassword: true,
  },
  lastResult: null,
} as const satisfies NotificationSettings;

/** コード連結機能で分かれた QR の画像。1 枚に 1 つずつ写す。 */
export async function linkedImages(request: APIRequestContext, bytes: readonly number[], count: number) {
  const data = { content: Buffer.from(bytes).toString("base64"), count };
  const images: string[] = await (await request.post(`${DUMMY}/__test__/linked-codes`, { data })).json();
  return images.map((image) => Buffer.from(image, "base64"));
}

/** QR から読めたことにする、処方薬が 1 つの記録。`changes` の項目だけを置き換える。 */
export const codeRecord = (changes: Partial<CodeRecord> = {}): CodeRecord => ({
  patient: { name: "見本 太郎", isHolder: true },
  kind: "visit",
  visitedOn: null,
  dispensedOn: "2026-04-01",
  hospital: "見本病院",
  pharmacy: "見本薬局",
  medications: [codeMedication()],
  remarks: [],
  warnings: [],
  registered: null,
  ...changes,
});

/** QR から読んだ薬。 */
export const codeMedication = (
  changes: Partial<CodeRecord["medications"][number]> = {},
): CodeRecord["medications"][number] => ({
  kind: "prescription",
  name: "見本錠 5mg",
  dosageForm: "internal",
  doseAmount: "3",
  unit: { code: "tablet", name: null, icon: "tablet" },
  usage: "【分３ 毎食後服用】",
  suggestedDosage: null,
  days: 7,
  takenFrom: null,
  takenUntil: null,
  ...changes,
});

/** QR の原文。画面に欄がない項目と、見出しの分からない行を含む。 */
export const codeOriginal: CodeOriginal = {
  sections: [
    {
      title: "患者",
      items: [
        { label: "氏名", text: "見本 太郎", day: null },
        { label: "生年月日", text: "S550101", day: "1980-01-01" },
        { label: "住所", text: "見本県見本市見本町 1 丁目 11 番 見本ビル 5 階", day: null },
      ],
    },
    {
      title: "患者の特記",
      items: [
        { label: "種別", text: "アレルギー歴", day: null },
        { label: "内容", text: "乳製品", day: null },
      ],
    },
    { title: "備考", items: [{ label: "内容", text: `https://example.com/${"long".repeat(20)}`, day: null }] },
    { title: null, items: [{ label: null, text: "999,<b>新しい行</b>", day: null }] },
  ],
  text: `JAHISTC08,1\r\n1,見本 太郎,1,S550101\r\n2,1,乳製品,1\r\n501,https://example.com/${"long".repeat(20)},1\r\n`,
  slip: {
    day: "2026-04-01",
    patient: [
      { label: "氏名", text: "見本 太郎", day: null, personal: "name" },
      { label: "生年月日", text: "S550101", day: "1980-01-01", personal: "birthday" },
      { label: "住所", text: "見本県見本市見本町 1 丁目 11 番 見本ビル 5 階", day: null, personal: "address" },
      { label: "アレルギー歴", text: "乳製品", day: null, personal: "history" },
    ],
    prescriber: [
      { label: "医療機関", text: "見本病院", day: null, personal: "hospital" },
      { label: "処方医", text: "見本 次郎", day: null, personal: "doctor" },
    ],
    groups: [
      {
        form: "internal",
        medicines: [{ name: "原文の薬 5mg", amount: "3錠", notes: [] }],
        usage: ["【分３ 毎食後服用】"],
        quantity: "7日分",
        notes: [],
      },
    ],
    notes: [{ label: null, text: "999,<b>新しい行</b>", day: null, personal: "note" }],
    dispenser: [{ label: "薬局", text: "見本薬局 駅前店", day: null, personal: "pharmacy" }],
  },
};

/** ダミーに記録を 1 件足す。`from` が "code" なら、QR から登録したものにする。先に `code_records` を決めておく。 */
export async function importRecord(request: APIRequestContext, from: "code" | "manual" = "code"): Promise<number> {
  const prescription = {
    ...{ kind: "visit", visitedOn: null, dispensedOn: "2026-04-01", hospital: "見本病院", pharmacy: null },
    ...{ conditions: [], hospitalPaidYen: null, pharmacyPaidYen: null, note: "", medications: [] },
  };
  const response =
    from === "code"
      ? await request.post(`${DUMMY}/api/v1/code-imports`, { data: { codes: ["AAAA"], record: 0, prescription } })
      : await request.post(`${DUMMY}/api/v1/prescriptions`, { data: prescription });
  return (await response.json()).id;
}

/** ダミーに、別のアドレスで登録したパスキーを 1 つ足す。 */
export async function addPasskey(request: APIRequestContext, name: string): Promise<void> {
  await setDummy(request, { passkey_domain: "another-address.example" });
  await request.post(`${DUMMY}/api/v1/account/passkeys`, { data: { id: "AAAA" } });
  await request.put(`${DUMMY}/api/v1/account/passkeys/1`, { data: { name } });
  await setDummy(request, { passkey_domain: "localhost" });
}

/** ダミーの薬に、「飲んだ」を押し忘れた回を足す。自動の残量も、その分だけ減る。 */
export async function addUntaken(
  request: APIRequestContext,
  medicationId: number,
  ...doses: { readonly at: string; readonly amount: string }[]
): Promise<void> {
  await request.post(`${DUMMY}/__test__/untaken`, { data: { medicationId, doses } });
}

/** ダミーの薬に、前の回と近すぎて、飲むかの答えを待つ回を足す。 */
export async function addWaiting(
  request: APIRequestContext,
  medicationId: number,
  ...doses: { readonly at: string; readonly previousAt: string; readonly amount: string }[]
): Promise<void> {
  await request.post(`${DUMMY}/__test__/waiting`, { data: { medicationId, doses } });
}

/**
 * ダミーに今ある自分の記録を、ほかの人から共有されたものに変える。
 * @param items 処方の内容のほかに見せる項目
 * @param changes 手帳の値。`edit` は編集を許す項目、`deletable` は削除の許可で、省略すると見るだけになる
 */
export async function receiveHandbook(
  request: APIRequestContext,
  items: readonly Exclude<ShareItem, "content">[],
  changes: Partial<Handbook> & { readonly edit?: readonly ShareItem[]; readonly deletable?: boolean } = {},
): Promise<void> {
  const { edit = [], deletable = false, ...rest } = changes;
  const handbook: Handbook = {
    id: 7,
    loginName: "hanako",
    name: null,
    timeZone: null,
    newRecord: null,
    mails: [],
    ...rest,
  };
  await request.post(`${DUMMY}/__test__/handbook`, { data: { handbook, items, edit, deletable } });
}

/**
 * 保存した後の読み直しを遅くする。新しい値が届く前に次の操作をしても、前の変更が消えないことを確かめるために使う。
 * 画面を開いた後に呼ぶ。保存（GET のほか）は遅くしない。
 * @param path 読み直す API の、`/api/v1` の後ろの部分
 */
export async function slowReload(page: Page, path: string): Promise<void> {
  await page.route(`**/api/v1${path}`, async (route) => {
    if (route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
}

/**
 * 画面のテストでの今。日本では 4 月 1 日（水）の 12:00 で、朝の分は過ぎ、夕の分はこれからになる。
 * ほかの時刻で確かめるテストは、`page.clock` で変える。
 */
export const NOW = "2026-04-01T03:00:00Z";

/**
 * 前のテストの状態が残らないように、毎回ダミーを初期値に戻し、時刻を `NOW` に固定する `test`。
 * どの画面でも CSP の違反があれば失敗させる。違反すると、画面の一部が黙って動かなくなるためである。
 */
export const test = base.extend<{ fixedClock: void; resetDummy: void; noCspViolation: void }>({
  // 本物の時刻に頼ると、実行した日によって結果が変わる。
  fixedClock: [
    async ({ page }, use) => {
      await page.clock.setFixedTime(NOW);
      await use();
    },
    { auto: true },
  ],
  noCspViolation: [
    async ({ page }, use) => {
      const violations: string[] = [];
      page.on("console", (message) => {
        if (message.text().includes("Content Security Policy")) violations.push(message.text());
      });
      await use();
      expect(violations).toEqual([]);
    },
    { auto: true },
  ],
  resetDummy: [
    async ({ request }, use) => {
      await request.post(`${DUMMY}/__test__/reset`);
      await use();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
