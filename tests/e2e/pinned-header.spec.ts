import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, setDummy, SINGLE_ACCOUNT, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1/prescriptions";

/** 記録を `count` 件登録し、最後の記録の番号を返す。どの画面もスクロールする量にする。 */
async function addRecords(request: APIRequestContext, count: number, changes: object = {}): Promise<number> {
  let id = 0;
  for (let index = 0; index < count; index++) {
    const response = await request.post(API, {
      data: {
        kind: "visit",
        visitedOn: "2026-04-01",
        dispensedOn: "2026-04-01",
        hospital: "テスト医院",
        pharmacy: "テスト薬局",
        conditions: ["テスト症"],
        hospitalPaidYen: null,
        pharmacyPaidYen: null,
        note: "",
        medications: Array.from({ length: 8 }, (_, order) => ({
          id: null,
          kind: "prescription",
          name: `テスト薬 ${order + 1}`,
          dosageForm: "as_needed",
          doseAmount: "1",
          unit: { code: "tablet", name: null },
          dosage: null,
          usage: "痛いとき",
          days: 7,
          totalOverride: "21",
          acquired: true,
          shop: null,
          purchasedOn: null,
          paidYen: null,
          tracking: { firstDoseAt: null },
        })),
        ...changes,
      },
    });
    expect(response.ok()).toBe(true);
    id = (await response.json()).id;
  }
  return id;
}

/** 一番下まで送り、内容が動いたことを確かめる。 */
async function scrollDown(page: Page) {
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(100);
}

/** 画面ごとに、開き方と、固定する部分の中にあるものを決める。 */
const SCREENS: {
  name: string;
  open: (page: Page, id: number) => Promise<unknown>;
  parts: (page: Page) => Locator[];
}[] = [
  {
    name: "今日",
    open: (page) => page.goto("/"),
    parts: (page) => [page.getByRole("heading", { name: "今日", exact: true })],
  },
  {
    name: "記録",
    open: (page) => page.goto("/prescriptions"),
    parts: (page) => [
      page.getByRole("heading", { name: "記録", exact: true }),
      page.getByRole("link", { name: "ごみ箱" }),
    ],
  },
  {
    name: "記録 1 件",
    open: (page, id) => page.goto(`/prescriptions/${id}`),
    parts: (page) => [
      page.getByRole("link", { name: "修正する", exact: true }),
      page.getByText("テスト症", { exact: true }),
      page.getByText("テスト医院、テスト薬局"),
    ],
  },
  {
    name: "記録の修正",
    open: (page, id) => page.goto(`/prescriptions/${id}/edit`),
    parts: (page) => [page.getByRole("heading", { level: 1 }), page.getByRole("list", { name: "登録の手順" })],
  },
  {
    name: "記録の追加",
    open: async (page) => {
      await page.goto("/prescriptions/new");
      await page.getByLabel("調剤日").fill("2026-04-02");
      await page.getByRole("button", { name: "薬へ進む" }).click();
      await page.getByLabel("薬の名前").waitFor();
    },
    parts: (page) => [
      page.getByRole("heading", { name: "記録を追加" }),
      page.getByRole("list", { name: "登録の手順" }),
    ],
  },
  {
    name: "ごみ箱",
    open: (page) => page.goto("/trash"),
    parts: (page) => [
      page.getByRole("heading", { name: "ごみ箱" }),
      page.getByRole("link", { name: "前の画面に戻る" }),
    ],
  },
];

for (const { name, open, parts } of SCREENS) {
  test(`${name}の見出しは固定し、極めて小さい画面では内容と一緒に流す`, async ({ page, request }) => {
    const id = await addRecords(request, 12);
    if (name === "ごみ箱") for (let old = 1; old < id; old++) await request.delete(`${API}/${old}`);
    // 「記録の追加」のように短い画面も、必ずスクロールする高さにする。
    await page.setViewportSize({ width: 360, height: 500 });
    await open(page, id);
    for (const part of parts(page)) await expect(part).toBeInViewport({ ratio: 1 });
    await expect(page.locator("[data-pinned]")).toHaveAttribute("data-pinned", "true");
    await scrollDown(page);
    for (const part of parts(page)) await expect(part).toBeInViewport({ ratio: 1 });

    for (const size of [
      { width: 320, height: 480 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      await expect(page.locator("[data-pinned]")).toHaveAttribute("data-pinned", "false");
      await scrollDown(page);
      for (const part of parts(page)) await expect(part).not.toBeInViewport();
    }
  });
}

test("見出しが画面の半分を超える記録では、固定しない", async ({ page, request }) => {
  const conditions = Array.from({ length: 10 }, (_, index) => `とても長い名前のテスト用の症状 ${index + 1}`);
  const id = await addRecords(request, 1, { conditions });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(`/prescriptions/${id}`);
  const edit = page.getByRole("link", { name: "修正する", exact: true });
  await edit.waitFor();
  await scrollDown(page);
  await expect(edit).not.toBeInViewport();
});

test("キーボードで前の欄に戻っても、固定した見出しに隠れない", async ({ page, request }) => {
  const id = await addRecords(request, 1);
  await page.setViewportSize({ width: 360, height: 500 });
  await page.goto(`/prescriptions/${id}`);
  const header = page.locator("[data-pinned=true]");
  await header.waitFor();
  await scrollDown(page);
  await page.getByRole("button", { name: /ごみ箱/ }).focus();
  const bottom = (await header.boundingBox())!.height;
  for (let count = 0; count < 12; count++) {
    await page.keyboard.press("Shift+Tab");
    const top = await page.evaluate(() => {
      const active = document.activeElement!;
      return active.closest("[data-pinned], nav") ? null : active.getBoundingClientRect().top;
    });
    if (top !== null) expect(top).toBeGreaterThanOrEqual(bottom - 1);
  }
});

test("キーボードで次の欄に進んでも、下のメニューに隠れない", async ({ page }, { project }) => {
  test.skip(project.name === "pc", "広い画面では、メニューを左に置く");
  await page.goto("/account/timings");
  await page.getByRole("button", { name: "保存する" }).waitFor();
  const top = (await page.getByRole("navigation").boundingBox())!.y;
  let moved = 0;
  for (let count = 0; count < 60; count++) {
    await page.keyboard.press("Tab");
    const bottom = await page.evaluate(() => {
      const active = document.activeElement!;
      return active.closest("nav, body > :not(main)") || active === document.body
        ? null
        : active.getBoundingClientRect().bottom;
    });
    if (bottom === null) break;
    expect(bottom).toBeLessThanOrEqual(top);
    moved += 1;
  }
  // 途中で終わらず、メニューの手前まで進んだことを確かめる。
  expect(moved).toBeGreaterThan(20);
});

/** 見出しだけを固定する画面。設定の画面は、分類のどの段でも同じにする。 */
const TITLED = [
  ["/account", "アカウント"],
  ["/account/display", "表示"],
  ["/account/notifications", "通知"],
  ["/account/smtp", "メールサーバー"],
  ["/account/timings", "服用の時刻"],
  ["/account/units", "単位"],
  ["/account/dosages", "よく使う用法"],
  ["/account/ai", /用法の AI 自動判別/],
  ["/account/licenses", "ライセンス"],
  ["/account/account/history", "操作の履歴"],
  ["/account/account/password", "パスワードを変える"],
  ["/users", "利用者の管理"],
  ["/prescriptions/import", /QR/],
] as const;

test("設定などのどの画面でも、見出しを固定する", async ({ page }) => {
  for (const [path, name] of TITLED) {
    await page.setViewportSize({ width: 360, height: 500 });
    await page.goto(path);
    const heading = page.getByRole("heading", { level: 1, name });
    await expect(heading).toBeVisible();
    // 短い画面も、必ずスクロールする高さにする。
    await page.evaluate(() => (document.querySelector("main")!.style.minHeight = "2000px"));
    await scrollDown(page);
    await expect(heading, path).toBeInViewport({ ratio: 1 });
  }
});

test("固定した見出しをダブルタップすると、一番上に戻る", async ({ page, request }) => {
  await setDummy(request, { display: SINGLE_ACCOUNT });
  await page.goto("/account");
  const heading = page.getByRole("heading", { level: 1 });
  await expect(page.locator("[data-pinned=true]")).toBeVisible();
  await page.getByRole("heading", { name: "システム" }).waitFor();
  await scrollDown(page);
  // 1 回だけでは戻らない。間を空けた 2 回も、数えない。
  await heading.click();
  await page.waitForTimeout(500);
  await heading.click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(100);
  await heading.dblclick();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});
