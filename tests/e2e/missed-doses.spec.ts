import type { APIRequestContext } from "@playwright/test";
import { addUntaken, expect, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 日本では 3 月 30 日（月）と 31 日（火）の 19:00、4 月 1 日（水）の 8:00。最後のものだけが、今日の回になる。 */
const MONDAY = { at: "2026-03-30T10:00:00.000Z", amount: "1" };
const TUESDAY = { at: "2026-03-31T10:00:00.000Z", amount: "1" };
const THIS_MORNING = { at: "2026-03-31T23:00:00.000Z", amount: "1" };

/** 手動の管理を ON にし、朝と夕に 1 錠ずつ飲む薬を、1 つずつの記録にして登録する。ID は 1 から順に付く。 */
async function register(request: APIRequestContext, ...names: string[]) {
  await request.put(`${API}/account/stock`, { data: { manual: true, overdueMinutes: 120 } });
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

const TITLE = "「飲んだ」を押していない回があります";

test("押し忘れた薬を 1 つの知らせにまとめ、薬ごとに答える", async ({ page, request }) => {
  await register(request, "薬 A", "薬 B", "薬 C");
  await page.goto("/");
  await expect(page.getByRole("region", { name: "8:00" })).toBeVisible();
  await expect(page.getByText(TITLE)).toHaveCount(0);

  await addUntaken(request, 1, MONDAY, TUESDAY, THIS_MORNING);
  await addUntaken(request, 2, TUESDAY);
  await page.reload();
  const notice = page.getByRole("region", { name: TITLE });
  const [a, b] = ["薬 A", "薬 B"].map((name) => notice.getByRole("listitem").filter({ hasText: name }));
  await expect(a!).toContainText("3月30日(月) 19:00 の分から、3 回分をまだ押していません。");
  await expect(a!).toContainText(/自動\s*11 錠\s*手動\s*14 錠\s*差\s*3 錠/);
  await expect(b!).toContainText("3月31日(火) 19:00 の分をまだ押していません。");
  await expect(b!.getByText("1 回ずつ答える")).toHaveCount(0);
  await expect(notice).not.toContainText("薬 C");
  // 答えるまで残るものなので、並びのいちばん上に出す。
  const top = (await notice.boundingBox())!.y;
  expect(top).toBeLessThan((await page.getByRole("region", { name: "8:00" }).boundingBox())!.y);

  await b!.getByRole("button", { name: "飲まなかった" }).click();
  await expect(b!).toHaveCount(0);
  await a!.getByRole("button", { name: "すべて飲んだ" }).click();
  await expect(notice).toHaveCount(0);
  // 今日の回にも、答えが出る。
  const morning = page.getByRole("region", { name: "8:00" });
  await expect(morning.getByRole("button", { name: /^9:00 の 薬 A を取り消す$/ })).toBeVisible();

  for (const [id, amounts] of [
    [1, /自動\s*11 錠\s*手動\s*11 錠/],
    [2, /自動\s*14 錠\s*手動\s*14 錠/],
  ] as const) {
    await page.goto(`/prescriptions/${id}`);
    await expect(page.getByRole("region", { name: /の残量$/ })).toContainText(amounts);
  }
});

test("1 回ずつ答え、今日の回の「飲まなかった」は「今日」から取り消す", async ({ page, request }) => {
  await register(request, "薬 A");
  await addUntaken(request, 1, TUESDAY, THIS_MORNING);
  await page.goto("/");
  const notice = page.getByRole("region", { name: TITLE });
  await notice.getByText("1 回ずつ答える").click();
  await expect(notice.getByRole("list", { name: "薬 A の押していない回" }).getByRole("listitem")).toHaveCount(2);
  await notice.getByRole("button", { name: "薬 A 4月1日(水) 8:00: 飲まなかった" }).click();
  // 残りが 1 回になったら、その回だけに答える形になる。
  await expect(notice).toContainText("3月31日(火) 19:00 の分をまだ押していません。");
  await expect(notice).toContainText(/自動\s*13 錠\s*手動\s*14 錠\s*差\s*1 錠/);

  const morning = page.getByRole("region", { name: "8:00" });
  await expect(morning).toContainText(/過ぎました.*飲みませんでした/s);
  await expect(morning.getByRole("button", { name: "薬 A を飲んだ" })).toHaveCount(0);
  await morning.getByRole("button", { name: "薬 A を飲まないという答えを取り消す" }).click();
  await expect(morning.getByRole("button", { name: "薬 A を飲んだ" })).toBeVisible();
  await expect(notice).toContainText("2 回分をまだ押していません");

  // 「今日」の「飲んだ」を押しても、知らせから外れる。
  await morning.getByRole("button", { name: "薬 A を飲んだ" }).click();
  await expect(notice).toContainText("3月31日(火) 19:00 の分をまだ押していません。");
});

test("記録の画面でも知らせ、実数を入れて両方をそろえる", async ({ page, request }) => {
  await register(request, "薬 A");
  await addUntaken(request, 1, MONDAY, TUESDAY);
  await page.goto("/prescriptions/1");
  const stock = page.getByRole("region", { name: "薬 A の残量" });
  await expect(stock).toContainText(/2 回分をまだ押していません.*自動\s*12 錠\s*手動\s*14 錠\s*差\s*2 錠/s);
  // 同じ残量を 2 度は出さない。
  await expect(stock.getByText("手動", { exact: true })).toHaveCount(1);
  await stock.getByRole("button", { name: "薬 A: 実数を入力" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("自動と手動の両方を、この数にします。");
  await expect(dialog.getByLabel("次に飲む回")).toHaveCount(0);
  await dialog.getByLabel("今の残量（錠）").fill("13");
  const sent = page.waitForRequest((item) => item.method() === "PUT");
  await dialog.getByRole("button", { name: "保存する" }).click();
  expect((await sent).postDataJSON()).toEqual({ amount: "13", firstDoseAt: null });
  await expect(dialog).toHaveCount(0);
  await expect(stock).toContainText(/自動\s*13 錠\s*手動\s*13 錠/);
  await expect(stock).not.toContainText("押していません");
});

test("答えられなければ、伝えて読み直す", async ({ page, request }) => {
  await register(request, "薬 A");
  await addUntaken(request, 1, TUESDAY);
  await page.goto("/");
  const error = { error: { code: "dose_not_takable" } };
  await page.route("**/api/v1/medications/1/doses", (route) => route.fulfill({ status: 409, json: error }));
  const notice = page.getByRole("region", { name: TITLE });
  const reloaded = page.waitForResponse("**/api/v1/today");
  await notice.getByRole("button", { name: "薬 A: 飲んだことにする" }).click();
  await reloaded;
  await expect(notice.getByRole("alert")).toContainText("予定が変わった");
  await expect(notice.getByRole("button", { name: "薬 A: 飲んだことにする" })).toBeEnabled();
});
