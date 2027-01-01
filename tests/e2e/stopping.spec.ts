import type { APIRequestContext, Page } from "@playwright/test";
import { addUntaken, expect, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 朝と夕に 1 錠ずつ飲む薬をまとめて、1 つの記録として登録する。記録と薬の ID は、どちらも 1 から順に付く。 */
async function register(request: APIRequestContext, ...names: string[]) {
  const medications = names.map((name) => ({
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
  }));
  const empty = { hospital: null, pharmacy: null, conditions: [], hospitalPaidYen: null, pharmacyPaidYen: null };
  const record = { kind: "visit", visitedOn: "2026-04-01", dispensedOn: null, note: "", ...empty, medications };
  await request.post(`${API}/prescriptions`, { data: record });
}

/** 記録の画面の、薬 1 つの枠。 */
const itemOf = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });

test("切り替え先を選んで薬をやめ、後から再開する", async ({ page, request }) => {
  await register(request, "前の薬", "続ける薬");
  await register(request, "新しい薬");
  await page.goto("/prescriptions/1");
  const item = itemOf(page, "前の薬");
  await item.getByRole("button", { name: "前の薬: この薬をやめる" }).click();
  const dialog = page.getByRole("dialog", { name: "前の薬 をやめる" });
  await expect(dialog).toContainText("自己判断でやめず、医師や薬剤師に相談してください。");
  await dialog.getByRole("radio", { name: "医師の指示" }).check();
  await expect(dialog.getByLabel("切り替え先の記録")).toHaveCount(0);
  await dialog.getByRole("radio", { name: "別の処方に切り替えた" }).check();
  // 自分の記録は、切り替え先に出さない。
  await expect(dialog.getByLabel("切り替え先の記録").getByRole("option")).toHaveText([
    "選ばない",
    "2026年4月1日(水) 新しい薬",
  ]);
  await dialog.getByLabel("切り替え先の記録").selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "やめる", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const stopped = item.getByRole("region", { name: "前の薬 の服用の中止" });
  await expect(stopped).toContainText("2026年4月1日から（別の処方に切り替えた）");
  // 残量は残すが、もう減らないので、残りの日数と次の回は出さない。
  const stock = item.getByRole("region", { name: "前の薬 の残量" });
  await expect(stock).toContainText("14 錠");
  await expect(stock).not.toContainText(/日分|次は/);
  await stock.getByRole("button", { name: "残量を直す" }).click();
  await expect(page.getByRole("dialog").getByRole("textbox")).toHaveCount(1);
  await expect(page.getByRole("dialog").getByRole("combobox")).toHaveCount(0);
  await page.getByRole("button", { name: "閉じる" }).click();
  await stopped.getByRole("link", { name: "切り替え先: 2026年4月1日(水) 新しい薬" }).click();
  await expect(page.getByRole("heading", { name: "新しい薬" })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "8:00" })).toContainText("続ける薬");
  await expect(page.getByText("前の薬")).toHaveCount(0);
  await page.goto("/prescriptions/1");
  await item.getByRole("button", { name: "前の薬 を再開する" }).click();
  await expect(item.getByRole("button", { name: "前の薬: この薬をやめる" })).toBeVisible();
  await expect(stock).toContainText("次は");
});

test("やめる前の押し忘れは、やめている間は知らせず、再開したらまた知らせる", async ({ page, request }) => {
  await request.put(`${API}/account/stock`, { data: { manual: true, overdueMinutes: 120 } });
  await register(request, "前の薬");
  await addUntaken(request, 1, { at: "2026-03-31T10:00:00.000Z", amount: "1" });
  await register(request, "続ける薬");
  await request.put(`${API}/medications/1/status`, { data: { status: "stopped", reason: "other", switchedTo: null } });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "8:00" })).toContainText("続ける薬");
  await expect(page.getByText("前の薬")).toHaveCount(0);
  await page.goto("/prescriptions/1");
  const missed = page.getByText("3月31日(火) 19:00 の分をまだ押していません。");
  const resume = page.getByRole("button", { name: "前の薬 を再開する" });
  await expect(resume).toBeVisible();
  await expect(missed).toHaveCount(0);
  await resume.click();
  await expect(missed).toBeVisible();

  await page.goto("/");
  const notice = page.getByRole("region", { name: "「飲んだ」を押していない回があります" });
  await expect(notice).toContainText("前の薬");
  await notice.getByRole("button", { name: "飲まなかった" }).click();
  await expect(notice).toHaveCount(0);
});

test("処方の薬をまとめてやめ、まとめてやめた薬だけを再開する", async ({ page, request }) => {
  await register(request, "薬 A", "薬 B", "薬 C");
  await page.goto("/prescriptions/1");
  await itemOf(page, "薬 A").getByRole("button", { name: "薬 A: この薬をやめる" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "やめる", exact: true }).click();
  await page.getByRole("button", { name: "すべての薬をやめる" }).click();
  const dialog = page.getByRole("dialog", { name: "すべての薬をやめる" });
  await dialog.getByRole("radio", { name: "症状がなくなった" }).check();
  await dialog.getByRole("button", { name: "やめる", exact: true }).click();
  await expect(page.getByRole("region", { name: /の服用の中止$/ })).toHaveCount(3);
  await expect(page.getByRole("button", { name: "すべての薬をやめる" })).toHaveCount(0);

  await page.getByRole("button", { name: "まとめてやめた 2 つの薬を再開する" }).click();
  await expect(page.getByRole("region", { name: /の服用の中止$/ })).toHaveCount(1);
  await expect(itemOf(page, "薬 A").getByRole("button", { name: "薬 A を再開する" })).toBeVisible();
});

/** 用法を文だけで書いた薬を、画面から登録する。 */
async function registerOnScreen(page: Page, name: string) {
  await page.goto("/prescriptions/new");
  await page.getByLabel("受診日").fill("2026-04-01");
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await page.getByLabel("薬の名前").fill(name);
  await page.getByLabel("総量（空なら自動で計算）").fill("14");
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
}

test("同じ薬を登録したら、前の薬をやめるかを聞く", async ({ page, request }) => {
  await register(request, "薬 A", "薬 B");
  await registerOnScreen(page, "薬 A");
  const dialog = page.getByRole("dialog", { name: "前の薬をやめますか？" });
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
  await dialog.getByRole("checkbox", { name: "薬 A、2026年4月1日(水)" }).uncheck();
  await expect(dialog.getByRole("button", { name: "選んだ薬をやめる" })).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "選んだ薬をやめる" }).click();
  await expect(page).toHaveURL(/\/prescriptions\/2$/);

  await page.goto("/prescriptions/1");
  await expect(page.getByRole("region", { name: "薬 A の服用の中止" })).toContainText(
    "切り替え先: 2026年4月1日(水) 薬 A",
  );
  await page.goto("/prescriptions");
  await expect(page.getByRole("link", { name: /薬 B/ })).toContainText(/薬 A\s*中止\s*薬 B$/);

  // やめない場合も、保存した記録に移る。もう一度保存されることはない。
  await registerOnScreen(page, "薬 A");
  await page.getByRole("dialog").getByRole("button", { name: "やめずに続ける" }).click();
  await expect(page).toHaveURL(/\/prescriptions\/3$/);
  await registerOnScreen(page, "薬 A");
  await expect(page.getByRole("dialog").getByRole("checkbox")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/prescriptions\/4$/);
  await registerOnScreen(page, "薬 X");
  await expect(page).toHaveURL(/\/prescriptions\/5$/);
});
