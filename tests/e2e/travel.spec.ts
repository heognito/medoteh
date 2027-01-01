import type { APIRequestContext } from "@playwright/test";
import { addWaiting, expect, setDummy, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 今日の夕の回（日本では 4 月 1 日の 19:00）と、その 1 時間前に飲んだ前の回。 */
const EVENING = { at: "2026-04-01T10:00:00.000Z", previousAt: "2026-04-01T09:00:00.000Z", amount: "1" };

/** 朝と夕に 1 錠ずつ飲む薬を、1 つずつの記録にして登録する。ID は 1 から順に付く。 */
async function register(request: APIRequestContext, ...names: string[]) {
  for (const name of names) {
    const medication = {
      id: null,
      kind: "prescription",
      name,
      dosageForm: "internal",
      doseAmount: null,
      unit: { code: "tablet", name: null },
      dosage: {
        kind: "scheduled",
        mealRelation: "after_meal",
        doses: ["morning", "evening"].map((slot) => ({ slot, timing: null, amount: "1" })),
        dayRule: "daily",
        weekdays: [],
      },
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
    await request.post(`${API}/prescriptions`, { data: { ...record, medications: [medication] } });
  }
}

const QUESTION = "前の回から間もない薬があります";

test("飲む時刻が変わった日は、相談の案内を出す", async ({ page, request }) => {
  await register(request, "薬 A");
  await page.goto("/");
  const notice = page.getByRole("region", { name: "飲む時刻が変わりました" });
  await expect(page.getByRole("region", { name: "8:00" })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await setDummy(request, { times_moved: true });
  await page.reload();
  await expect(notice).toContainText("飲み方に迷ったら、医師や薬剤師に相談してください。");
});

test("近すぎる回を飲まないと答え、取り消してから、飲むと答える", async ({ page, request }) => {
  await register(request, "薬 A", "薬 B");
  await addWaiting(request, 1, EVENING);
  await page.goto("/");
  const notice = page.getByRole("region", { name: QUESTION });
  await expect(notice).toContainText("4月1日(水) 19:00 の分（1 錠）を飲みますか？");
  await expect(notice).toContainText("前の回（4月1日(水) 18:00）から約 1 時間しかあいていません。");
  await expect(notice).not.toContainText("薬 B");
  const evening = page.getByRole("region", { name: "19:00" });
  await expect(evening).toContainText("飲むかどうかを、上の知らせで選んでください。");

  await notice.getByRole("button", { name: "薬 A 4月1日(水) 19:00: 飲まない" }).click();
  await expect(notice).toHaveCount(0);
  await expect(evening).toContainText("飲まないことにしました");
  await evening.getByRole("button", { name: "薬 A を飲まないという答えを取り消す" }).click();
  await notice.getByRole("button", { name: /飲む$/ }).click();
  await expect(notice).toHaveCount(0);
  await expect(evening).not.toContainText(/飲むかどうか|飲まない/);
});

test("時刻を過ぎた回は、飲んだかどうかを聞き、答えるまで上に残す", async ({ page, request }) => {
  await register(request, "薬 A");
  await addWaiting(request, 1, EVENING);
  await page.clock.setFixedTime("2026-04-01T12:00:00Z");
  await page.goto("/");
  const notice = page.getByRole("region", { name: QUESTION });
  const groups = page.getByRole("region", { name: /^\d+:\d\d$/ });
  // 答えていない回は済んだものとせず、過ぎた朝の回より上に置く。
  await expect(groups.first()).toContainText("19:00");
  await notice.getByRole("button", { name: /飲んだ$/ }).click();
  await expect(notice).toHaveCount(0);
  await expect(groups.first()).toContainText("8:00");
});

test("手動の管理が ON なら、一覧の「飲んだ」でも答えられる", async ({ page, request }) => {
  await request.put(`${API}/account/stock`, { data: { manual: true, overdueMinutes: 120 } });
  await register(request, "薬 A", "薬 B", "薬 C");
  await addWaiting(request, 1, EVENING);
  await page.goto("/");
  const evening = page.getByRole("region", { name: "19:00" });
  // まとめて押したときに、確かめる回まで答えたことにしない。
  await expect(evening.getByRole("button", { name: "2 つの薬をまとめて飲んだ" })).toBeVisible();
  await evening.getByRole("button", { name: "薬 A を飲んだ" }).click();
  await expect(page.getByRole("region", { name: QUESTION })).toHaveCount(0);
});

test("記録の画面でも、近すぎる回に答える", async ({ page, request }) => {
  await register(request, "薬 A");
  await addWaiting(request, 1, { ...EVENING, previousAt: "2026-04-01T09:20:00.000Z" });
  await page.goto("/prescriptions/1");
  const stock = page.getByRole("region", { name: "薬 A の残量" });
  await expect(stock).toContainText("から 40 分しかあいていません。");
  await stock.getByRole("button", { name: /飲まない$/ }).click();
  await expect(stock).not.toContainText("飲みますか？");
  await expect(stock).toContainText("14 錠");
});

test("薬を元の場所の時刻のままにし、現地の時刻に戻す", async ({ page, request }) => {
  // 日本から台湾へ移った後にする。
  await setDummy(request, { time_zone: { name: "Asia/Taipei", auto: false, previous: "Asia/Tokyo" } });
  await register(request, "薬 A");
  await page.goto("/prescriptions/1");
  const stock = page.getByRole("region", { name: "薬 A の残量" });
  const field = stock.getByLabel("飲む時刻");
  await expect(field.getByRole("option")).toHaveText([
    "今いる場所の時刻に合わせる",
    "台湾標準時 GMT+8 のまま",
    "日本標準時 GMT+9 のまま",
  ]);
  await expect(stock).toContainText("次は 4月1日(水) 8:00");
  await expect(stock).not.toContainText("元の場所では");
  await field.selectOption("Asia/Tokyo");
  await expect(stock).toContainText("元の場所では 4月1日(水) 9:00");

  // 残量を数え直すときの回も、元の場所の時刻で作る。8:00 と 19:00 は、台湾では 7:00 と 18:00 になる。
  await stock.getByRole("button", { name: "残量を直す" }).click();
  const doses = page.getByRole("dialog").getByLabel("次に飲む回").getByRole("option");
  await expect(doses.first()).toHaveText("4月1日(水) 18:00 夕食後");
  await expect(doses.nth(1)).toHaveText("4月2日(木) 7:00 朝食後");
  await page.getByRole("button", { name: "閉じる" }).click();

  await field.selectOption({ label: "今いる場所の時刻に合わせる" });
  await expect(stock).not.toContainText("元の場所では");
});
