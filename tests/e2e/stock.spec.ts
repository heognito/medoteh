import type { APIRequestContext } from "@playwright/test";
import { expect, setDummy, slowReload, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 朝食後と夕食後に 1 錠ずつ飲む用法。 */
const TWICE = {
  kind: "scheduled",
  mealRelation: "after_meal",
  doses: ["morning", "evening"].map((slot) => ({ slot, timing: null, amount: "1" })),
  dayRule: "daily",
  weekdays: [],
};

/** 薬が 1 つの受診の記録を、ダミーに直接登録する。 */
async function register(request: APIRequestContext, medication: Record<string, unknown>) {
  const base = {
    id: null,
    kind: "prescription",
    name: "テスト薬",
    dosageForm: "internal",
    doseAmount: null,
    unit: { code: "tablet", name: null },
    dosage: TWICE,
    usage: "",
    days: 7,
    totalOverride: "14",
    acquired: true,
    shop: null,
    purchasedOn: null,
    paidYen: null,
    tracking: { firstDoseAt: null },
  };
  const empty = { hospital: null, pharmacy: null, conditions: [], hospitalPaidYen: null, pharmacyPaidYen: null };
  const record = { kind: "visit", visitedOn: "2026-04-01", dispensedOn: null, note: "", ...empty };
  await request.post(`${API}/prescriptions`, { data: { ...record, medications: [{ ...base, ...medication }] } });
}

test("残量と次に飲む時刻を見せ、残量を直す", async ({ page, request }) => {
  await register(request, {});
  await page.goto("/prescriptions/1");
  const stock = page.getByRole("region", { name: "テスト薬 の残量" });
  await expect(stock.getByText("残り 14 錠")).toBeVisible();
  await expect(stock.getByText("7 日分")).toBeVisible();
  await expect(stock.getByText("次は 4月1日(水) 9:00")).toBeVisible();

  await stock.getByRole("button", { name: "残量を直す" }).click();
  const dialog = page.getByRole("dialog");
  const next = dialog.getByLabel("次に飲む回");
  await expect(next.getByRole("option")).toHaveText([
    "4月1日(水) 19:00 夕食後",
    "4月2日(木) 8:00 朝食後",
    /19:00/,
    /8:00/,
    /19:00/,
    /8:00/,
    /19:00/,
    /8:00/,
  ]);
  await dialog.getByLabel("今の残量（錠）").fill("9.5");
  await next.selectOption({ label: "4月2日(木) 8:00 朝食後" });
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(stock.getByText("残り 9.5 錠")).toBeVisible();
  await expect(stock.getByText("次は 4月2日(木) 8:00")).toBeVisible();
});

test("数えていない薬は、残量を入れて始める。未購入の薬には出さない", async ({ page, request }) => {
  await register(request, { tracking: null });
  await page.goto("/prescriptions/1");
  await page.getByRole("button", { name: "残量を数え始める" }).click();
  await page.getByLabel("今の残量（錠）").fill("0");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("飲み終わりました")).toBeVisible();

  await page.getByRole("switch", { name: "テスト薬 は購入済" }).click();
  await expect(page.getByText("飲み終わりました")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "残量を数え始める" })).toHaveCount(0);
});

test("自動で減らない薬では、そのことを伝える", async ({ page, request }) => {
  await register(request, { dosage: null, usage: "毎食後" });
  await page.goto("/prescriptions/1");
  await expect(page.getByText("自動では減りません")).toBeVisible();
  await page.getByRole("button", { name: "残量を直す" }).click();
  await expect(page.getByLabel("今の残量（錠）")).toHaveValue("14");
  await expect(page.getByLabel("次に飲む回")).toHaveCount(0);
});

test("登録するときに、もう飲んだ回から数え始める", async ({ page, request }) => {
  // 画面のタイムゾーンではなく、アカウントのタイムゾーンで回を並べる。
  await setDummy(request, { time_zone: { name: "Asia/Tokyo", auto: false, previous: null } });
  await page.goto("/prescriptions/new");
  await page.getByLabel("受診日").fill("2026-04-01");
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await page.getByLabel("薬の名前").fill("テスト薬");
  await expect(page.getByLabel("残量を数える")).toBeChecked();
  await expect(page.getByText("総量が分からないので")).toBeVisible();
  await page.getByRole("button", { name: /^用法/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "朝", exact: true }).check();
  await dialog.getByRole("button", { name: "決める" }).click();
  await page.getByLabel("総量（空なら自動で計算）").fill("7");
  await expect(page.getByText("総量が分からないので")).toHaveCount(0);

  const first = page.getByLabel("初めて飲む回");
  await expect(first.locator("option:checked")).toHaveText(/^4月2日\(木\)/);
  await first.selectOption({ index: 0 });
  await expect(first.locator("option:checked")).toHaveText(/^4月1日\(水\) .*（もう飲んだ）$/);
  const sent = page.waitForRequest((item) => item.method() === "POST");
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  const { medications } = (await sent).postDataJSON() as { medications: { tracking: { firstDoseAt: string } }[] };
  expect(medications[0]?.tracking.firstDoseAt).toMatch(/^2026-03-31T2/);
});

test("昔の記録は、初めから残量を数えない", async ({ page }) => {
  await page.goto("/prescriptions/new");
  await page.getByLabel("受診日").fill("2026-03-01");
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await page.getByLabel("薬の名前").fill("昔の薬");
  await page.getByLabel("日数").fill("7");
  const track = page.getByLabel("残量を数える");
  await expect(track).not.toBeChecked();
  // 日数を長くすると、まだ飲んでいる薬になる。
  await page.getByLabel("日数").fill("60");
  await expect(track).toBeChecked();
  await track.uncheck();
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("button", { name: "残量を数え始める" })).toBeVisible();
});

test("手動の管理を ON にすると、2 つの残量を並べる", async ({ page, request }) => {
  await register(request, {});
  await page.goto("/account/stock");
  const manual = page.getByRole("switch", { name: "手動でも管理する" });
  await expect(manual).not.toBeChecked();
  await manual.click();
  await expect(manual).toBeChecked();
  await page.goto("/prescriptions/1");
  const stock = page.getByRole("region", { name: "テスト薬 の残量" });
  await expect(stock).toContainText(/自動\s*14 錠\s*手動\s*14 錠/);
  await stock.getByRole("button", { name: "残量を直す" }).click();
  await expect(page.getByRole("dialog")).toContainText("自動と手動の両方を、この数にします。");

  await page.goto("/account/stock");
  await manual.click();
  await expect(manual).not.toBeChecked();
  await page.goto("/prescriptions/1");
  await expect(stock).toContainText("残り 14 錠");
  await expect(stock).not.toContainText("手動");
});

test("押し忘れを知らせるまでの時間を選ぶ。手動の管理が OFF なら出さない", async ({ page }) => {
  await page.goto("/account/stock");
  const manual = page.getByRole("switch", { name: "手動でも管理する" });
  const wait = page.getByLabel("「飲んだ」の押し忘れを知らせるまでの時間");
  await expect(manual).toBeVisible();
  await expect(wait).toHaveCount(0);
  await manual.click();
  await expect(wait.locator("option:checked")).toHaveText("2 時間");
  await expect(wait.getByRole("option")).toHaveText(["30 分", "1 時間", "2 時間", "3 時間", "6 時間", "12 時間"]);
  await wait.selectOption("30 分");
  await expect(wait).toBeEnabled();
  await page.reload();
  await expect(wait.locator("option:checked")).toHaveText("30 分");
  // 時間だけを変えても、手動の管理は ON のままになる。
  await expect(manual).toBeChecked();
});

test("待たずに続けて変えても、前に選んだ時間が残る", async ({ page }) => {
  await page.goto("/account/stock");
  const manual = page.getByRole("switch", { name: "手動でも管理する" });
  const wait = page.getByLabel("「飲んだ」の押し忘れを知らせるまでの時間");
  await manual.click();
  await expect(wait).toBeEnabled();
  await slowReload(page, "/session");
  await wait.selectOption("30 分");
  await manual.click();
  await expect(wait).toHaveCount(0);
  await manual.click();
  await expect(wait.locator("option:checked")).toHaveText("30 分");
});

test("手動の管理を切り替えられなければ、元の状態のまま失敗を伝える", async ({ page }) => {
  const error = { error: { code: "internal" } };
  await page.route("**/api/v1/account/stock", (route) => route.fulfill({ status: 500, json: error }));
  await page.goto("/account/stock");
  const manual = page.getByRole("switch", { name: "手動でも管理する" });
  await manual.click();
  await expect(page.locator("main").getByRole("alert")).toBeVisible();
  await expect(manual).not.toBeChecked();
});
