import type { APIRequestContext, Page } from "@playwright/test";
import { expect, setDummy, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 時間帯ごとに 1 ずつ飲む用法。 */
const scheduled = (...slots: string[]) => ({
  kind: "scheduled",
  mealRelation: "after_meal",
  doses: slots.map((slot) => ({ slot, timing: null, amount: "1" })),
  dayRule: "daily",
  weekdays: [],
});

/** 薬を 1 つずつの記録にして、ダミーに直接登録する。 */
async function register(request: APIRequestContext, ...medications: Record<string, unknown>[]) {
  const base = {
    id: null,
    kind: "prescription",
    dosageForm: "internal",
    doseAmount: null,
    unit: { code: "tablet", name: null },
    usage: "",
    days: 7,
    totalOverride: "7",
    acquired: true,
    shop: null,
    purchasedOn: null,
    paidYen: null,
    tracking: { firstDoseAt: null },
  };
  const empty = { hospital: null, pharmacy: null, conditions: [], hospitalPaidYen: null, pharmacyPaidYen: null };
  const record = { kind: "visit", visitedOn: "2026-04-01", dispensedOn: null, note: "", ...empty };
  for (const medication of medications) {
    await request.post(`${API}/prescriptions`, { data: { ...record, medications: [{ ...base, ...medication }] } });
  }
}

test("今日飲む薬を時刻ごとに並べ、次の回を示す", async ({ page, request }) => {
  await register(
    request,
    { name: "朝夕の薬", dosage: scheduled("morning", "evening"), usage: "水で飲む" },
    { name: "夕の薬", dosage: scheduled("evening", "bedtime") },
    { name: "塗り薬", dosage: null, dosageForm: "external", usage: "かゆいところに塗る" },
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
  await expect(page.getByText("2026年4月1日(水)")).toBeVisible();
  const [morning, evening, night] = ["8:00", "19:00", "22:00"].map((name) => page.getByRole("region", { name }));
  await expect(morning!).toContainText(/朝食後.*過ぎました.*朝夕の薬.*1 錠.*水で飲む/s);
  await expect(evening!).toContainText(/夕食後.*次.*朝夕の薬.*夕の薬/s);
  await expect(night!.getByText("次", { exact: true })).toHaveCount(0);
  await expect(night!).not.toContainText("過ぎました");
  await expect(page.getByRole("listitem").filter({ hasText: "塗り薬" })).toContainText(
    /残り 7 錠.*かゆいところに塗る/s,
  );

  await evening!.getByRole("link", { name: "夕の薬", exact: true }).click();
  await expect(page).toHaveURL("/prescriptions/2");
  await page.getByRole("link", { name: "今日" }).click();
  await expect(morning!).toBeVisible();
});

test("時刻が来たら、次の回の印を移す", async ({ page, request }) => {
  await page.clock.install({ time: "2026-04-01T09:59:50Z" });
  await register(request, { name: "夕の薬", dosage: scheduled("evening", "bedtime") });
  await page.goto("/");
  const [evening, night] = ["19:00", "22:00"].map((name) => page.getByRole("region", { name }));
  await expect(evening!.getByText("次", { exact: true })).toBeVisible();
  await page.clock.runFor(40_000);
  await expect(evening!).toContainText("過ぎました");
  await expect(night!.getByText("次", { exact: true })).toBeVisible();
});

test("別のタイムゾーンでは、日付をまたいだ回を 25:00 のように書く", async ({ page, request }) => {
  // ダミーは日付を 4 月 1 日とする。オークランド（UTC+13）では、夕の回は 23:00、就寝前の回は翌日の 2:00 になる。
  await setDummy(request, { time_zone: { name: "Pacific/Auckland", auto: false, previous: null } });
  await register(request, { name: "夜の薬", dosage: scheduled("evening", "bedtime") });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "23:00" })).toBeVisible();
  await expect(page.getByRole("region", { name: "26:00" })).toBeVisible();
});

test("画面に戻ったら読み直す。薬がなければ登録に案内する", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.getByText("今日飲む予定はありません")).toBeVisible();
  await expect(page.getByRole("link", { name: "記録を追加" })).toBeVisible();
  await register(request, { name: "夕の薬", dosage: scheduled("evening") });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("region", { name: "19:00" })).toBeVisible();
  await expect(page.getByRole("link", { name: "記録を追加" })).toHaveCount(0);
});

/** 「今日」の回の時刻を、並んでいる順に返す。 */
const times = (page: Page) =>
  page
    .getByRole("region", { name: /^\d+:\d\d$/ })
    .getByRole("heading")
    .locator("span:first-child");

test("まだの回を上に並べ、時刻順にも変えられる", async ({ page, request }) => {
  await page.clock.install({ time: "2026-04-01T09:59:50Z" });
  await register(request, { name: "朝夕の薬", dosage: scheduled("morning", "evening", "bedtime") });
  await page.goto("/");
  await expect(times(page)).toHaveText(["19:00", "22:00", "8:00"]);
  // 開いている間に時刻が来た回も、下へ移す。
  await page.clock.runFor(40_000);
  await expect(times(page)).toHaveText(["22:00", "8:00", "19:00"]);

  const order = page.getByLabel("並び順");
  await expect(order).toHaveValue("pending_first");
  await order.selectOption("時刻順");
  await expect(times(page)).toHaveText(["8:00", "19:00", "22:00"]);
  await page.reload();
  await expect(order).toHaveValue("time");
  await expect(times(page)).toHaveText(["8:00", "19:00", "22:00"]);

  // 保存できなければ、並び順を変えずに伝える。
  await page.route("**/api/v1/account/today", (route) => route.abort());
  await order.selectOption("まだの回を上に");
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(order).toHaveValue("time");
});

test("手動の管理が ON なら、押した回だけを下げ、押し忘れた回は上に残す", async ({ page, request }) => {
  await register(request, { name: "薬", dosage: scheduled("morning", "evening", "bedtime") });
  await turnOnManual(request);
  await page.goto("/");
  await expect(times(page)).toHaveText(["8:00", "19:00", "22:00"]);
  await page.getByRole("region", { name: "19:00" }).getByRole("button", { name: "薬 を飲んだ" }).click();
  await expect(times(page)).toHaveText(["8:00", "22:00", "19:00"]);
  await page.getByRole("button", { name: /取り消す/ }).click();
  await expect(times(page)).toHaveText(["8:00", "19:00", "22:00"]);

  // ON にする前の回は押せないので、過ぎていれば下げる。
  await page.route("**/api/v1/today", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.doses[0].takable = false;
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  await expect(times(page)).toHaveText(["19:00", "22:00", "8:00"]);
});

/** 痛いときに 1 錠飲む頓服の用法。 */
const AS_NEEDED = {
  kind: "as_needed",
  situations: ["pain"],
  otherSituation: null,
  amount: "1",
  dailyLimit: 2,
  intervalHours: 4,
};

test("頓服を飲んだことを記録し、上限を伝え、取り消す", async ({ page, request }) => {
  await register(request, { name: "痛み止め", dosageForm: "as_needed", dosage: AS_NEEDED });
  await page.goto("/");
  const item = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "痛み止め" }) });
  const take = page.getByRole("button", { name: "痛み止め を飲んだ" });
  await expect(take).toHaveText("1 錠 飲んだ");
  await take.click();
  // ダミーは、日本の 9:00 に飲んだことにする。
  await expect(item).toContainText("残り 6 錠");
  await expect(item).toContainText("9:00 に 1 錠");
  await expect(item).toContainText("あける時間の 4 時間がたつのは、4月1日(水) 13:00 です。");
  await expect(item).not.toContainText("1 日の上限の");
  // 達していても、飲んだことは記録できる。
  await take.click();
  await expect(item).toContainText("1 日の上限の 2 回に達しています。");
  await expect(item).toContainText("残り 5 錠");

  const cancel = page.getByRole("button", { name: "9:00 の 痛み止め を取り消す" });
  await cancel.first().click();
  await expect(cancel).toHaveCount(1);
  await expect(item).toContainText("残り 6 錠");
  await expect(item).not.toContainText("1 日の上限の");
});

test("1 回の量を決めていない頓服では、量を聞く。飲み終われば、記録できない", async ({ page, request }) => {
  const dosage = { ...AS_NEEDED, amount: null, dailyLimit: null, intervalHours: null };
  await register(request, { name: "頓服", dosageForm: "as_needed", dosage, totalOverride: "1.5" });
  await page.goto("/");
  const take = page.getByRole("button", { name: "頓服 を飲んだ" });
  const amount = page.getByLabel("飲んだ量（錠）");
  await amount.fill("0");
  await take.click();
  expect(await amount.evaluate((input: HTMLInputElement) => input.validity.patternMismatch)).toBe(true);
  await amount.fill("1.5");
  await take.click();
  await expect(page.getByText("飲み終わりました")).toBeVisible();
  await expect(take).toHaveCount(0);
  await page.getByRole("button", { name: /取り消す/ }).click();
  await expect(take).toBeVisible();
});

test("取り消せない記録には、取り消すボタンを出さず、失敗は伝える", async ({ page, request }) => {
  await register(request, { name: "頓服", dosageForm: "as_needed", dosage: AS_NEEDED });
  await page.goto("/");
  await page.route("**/api/v1/today", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const taken = [{ id: 1, at: "2026-04-01T00:00:00.000Z", amount: "1", cancellable: false }];
    body.unscheduled[0].intake.taken = taken;
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  await expect(page.getByRole("list", { name: "頓服 の今日の記録" })).toContainText("9:00 に 1 錠");
  await expect(page.getByRole("button", { name: /取り消す/ })).toHaveCount(0);

  const error = { error: { code: "dose_not_cancellable" } };
  await page.route("**/api/v1/medications/1/doses", (route) => route.fulfill({ status: 409, json: error }));
  await page.getByRole("button", { name: "頓服 を飲んだ" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "もう取り消せません" })).toBeVisible();
});

/** 手動の管理を ON にする。 */
const turnOnManual = (request: APIRequestContext) =>
  request.put(`${API}/account/stock`, { data: { manual: true, overdueMinutes: 120 } });

test("手動の管理が ON なら、同じ時刻の薬をまとめて記録し、1 つずつ取り消す", async ({ page, request }) => {
  await register(
    request,
    { name: "朝夕の薬", dosage: scheduled("morning", "evening") },
    { name: "夕の薬", dosage: scheduled("evening", "bedtime") },
  );
  await page.goto("/");
  await expect(page.getByRole("region", { name: "19:00" })).toBeVisible();
  await expect(page.getByRole("button", { name: /飲んだ/ })).toHaveCount(0);

  await turnOnManual(request);
  await page.reload();
  const [morning, evening, night] = ["8:00", "19:00", "22:00"].map((name) => page.getByRole("region", { name }));
  await expect(page.getByText("予定の時刻より早く押しても構いません")).toBeVisible();
  // 薬が 1 つの回には、まとめるボタンを出さない。
  await expect(morning!.getByRole("button")).toHaveText(["飲んだ"]);
  await evening!.getByRole("button", { name: "2 つの薬をまとめて飲んだ" }).click();
  // ダミーは、日本の 9:00 に押したことにする。早く押した回は済んだので、「次」は就寝前に移る。
  await expect(evening!).toContainText(/飲みました.*9:00 に押しました.*9:00 に押しました/s);
  await expect(night!.getByText("次", { exact: true })).toBeVisible();

  await evening!.getByRole("button", { name: "9:00 の 夕の薬 を取り消す" }).click();
  await expect(evening!.getByText("次", { exact: true })).toBeVisible();
  await expect(evening!.getByRole("button", { name: "夕の薬 を飲んだ", exact: true })).toBeVisible();
  await expect(evening!.getByRole("button", { name: /まとめて/ })).toHaveCount(0);

  await morning!.getByRole("button", { name: "朝夕の薬 を飲んだ" }).click();
  await expect(morning!).toContainText("飲みました");
  await morning!.getByRole("link", { name: "朝夕の薬" }).click();
  const stock = page.getByRole("region", { name: "朝夕の薬 の残量" });
  await expect(stock).toContainText(/自動\s*7 錠\s*手動\s*5 錠/);
});

test("予定が変わって記録できなければ、伝えて読み直す", async ({ page, request }) => {
  await register(request, { name: "夕の薬", dosage: scheduled("evening") });
  await turnOnManual(request);
  await page.goto("/");
  const error = { error: { code: "dose_not_takable" } };
  await page.route("**/api/v1/doses", (route) => route.fulfill({ status: 409, json: error }));
  const evening = page.getByRole("region", { name: "19:00" });
  const reloaded = page.waitForResponse("**/api/v1/today");
  await evening.getByRole("button", { name: "夕の薬 を飲んだ" }).click();
  await reloaded;
  await expect(evening.getByRole("alert")).toContainText("予定が変わった");
  await expect(evening.getByRole("button", { name: "夕の薬 を飲んだ" })).toBeEnabled();
});
