import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { addUntaken, addWaiting, expect, receiveHandbook, setDummy, slowReload, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 朝と夕に 1 錠ずつ飲む薬を、1 つの記録として登録する。記録と薬の ID は、どちらも 1 から順に付く。 */
async function register(request: APIRequestContext, name: string, changes: Record<string, unknown> = {}) {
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
    ...changes,
  };
  const empty = { hospital: null, pharmacy: null, conditions: [], hospitalPaidYen: null, pharmacyPaidYen: null };
  const record = { kind: "visit", visitedOn: "2026-04-01", dispensedOn: null, note: "", ...empty };
  await request.post(`${API}/prescriptions`, { data: { ...record, medications: [medication] } });
}

const switcher = (page: Page) => page.getByRole("navigation", { name: "手帳の切り替え" });
/** 共有のフォームの、項目ごとの権限。 */
const levelOf = (dialog: Locator, item: string, level: string) =>
  dialog.getByRole("group", { name: item, exact: true }).getByRole("radio", { name: level, exact: true });
const main = (page: Page) => page.getByRole("main");

test("共有を受けていなければ、手帳の切り替えを出さない", async ({ page, request }) => {
  await register(request, "自分の薬");
  for (const path of ["/", "/prescriptions"]) {
    await page.goto(path);
    await expect(main(page).getByRole("link", { name: "自分の薬" }).first()).toBeVisible();
    await expect(switcher(page)).toHaveCount(0);
  }
});

test("手帳を切り替えて、ほかの人の今日の薬を見る。操作はできない", async ({ page, request }) => {
  // 手動の管理をする人の手帳にする。押したかどうかは、このときだけ分かる。
  await request.put(`${API}/account/stock`, { data: { manual: true, overdueMinutes: 120 } });
  await register(request, "花子の薬");
  await receiveHandbook(request, ["schedule", "stock"], { timeZone: "Asia/Tokyo" });
  await register(request, "自分の薬");
  await page.goto("/");
  await expect(main(page)).toContainText("自分の薬");
  await expect(main(page)).not.toContainText("花子の薬");
  await expect(switcher(page).getByRole("link", { name: "自分の手帳" })).toHaveAttribute("aria-current", "page");

  await switcher(page).getByRole("link", { name: "hanako の手帳" }).click();
  await expect(page).toHaveURL("/today/7");
  await expect(switcher(page).getByRole("link", { name: "hanako の手帳" })).toHaveAttribute("aria-current", "page");
  // 過ぎた回には、まだ押していないことを伝える。これからの回には、何も書かない。
  await expect(page.getByRole("region", { name: "8:00" })).toContainText(/花子の薬.*押/s);
  await expect(page.getByRole("region", { name: "19:00" })).not.toContainText("押");
  await expect(main(page)).not.toContainText("自分の薬");
  await expect(main(page).getByRole("button")).toHaveCount(0);
  // 下の「今日」は選ばれたままで、押すと自分の手帳に戻る。
  await page.getByRole("link", { name: "今日", exact: true }).click();
  await expect(page).toHaveURL("/");
});

test("ほかの人の今日の薬は、持ち主のいる場所の時計で見せる", async ({ page, request }) => {
  await setDummy(request, { time_zone: { name: "Asia/Bangkok", auto: false, previous: null } });
  await register(request, "花子の薬");
  await receiveHandbook(request, ["schedule"], { timeZone: "Asia/Tokyo" });
  await page.goto("/today/7");
  await expect(page.getByRole("region", { name: "8:00" })).toBeVisible();
});

test("予定が見えない手帳と、共有されていない手帳", async ({ page, request }) => {
  await register(request, "花子の薬");
  await receiveHandbook(request, []);
  await page.goto("/today/7");
  await expect(main(page)).toContainText("予定");
  await expect(main(page)).not.toContainText("花子の薬");
  for (const path of ["/today/8", "/prescriptions/shared/8", "/today/abc"]) {
    await page.goto(path);
    await expect(main(page).getByRole("alert")).toBeVisible();
    await expect(main(page)).not.toContainText("花子の薬");
  }
});

test("見るだけの共有では、直す操作を出さない", async ({ page, request }) => {
  await register(request, "花子の薬");
  await addUntaken(request, 1, { at: "2026-03-31T23:00:00.000Z", amount: "1" });
  await addWaiting(request, 1, {
    at: "2026-04-01T02:00:00.000Z",
    previousAt: "2026-03-31T23:00:00.000Z",
    amount: "1",
  });
  await receiveHandbook(request, ["schedule", "stock"], { name: "母", timeZone: "Asia/Tokyo" });
  await page.goto("/prescriptions");
  await expect(page.getByRole("link", { name: "ごみ箱" })).toBeVisible();
  await switcher(page).getByRole("link", { name: "母 の手帳" }).click();
  await expect(page).toHaveURL("/prescriptions/shared/7");
  await expect(page.getByRole("link", { name: "ごみ箱" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "記録を追加" })).toHaveCount(0);

  await main(page)
    .getByRole("link", { name: /花子の薬/ })
    .click();
  await expect(page).toHaveURL("/prescriptions/1");
  await expect(main(page)).toContainText("母 の手帳");
  await expect(main(page)).toContainText("残り");
  await expect(main(page).getByRole("button")).toHaveCount(0);
  await expect(main(page).getByRole("switch")).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: "修正" })).toHaveCount(0);
  await page.getByRole("link", { name: "前の画面に戻る" }).click();
  await expect(page).toHaveURL("/prescriptions/shared/7");

  // URL を直接開いても、修正のフォームは出ない。
  await page.goto("/prescriptions/1/edit");
  await expect(main(page).getByRole("alert")).toBeVisible();
  await expect(main(page).getByRole("textbox")).toHaveCount(0);
});

test("まだ購入していない薬と、残量が見えない薬は、その状態だけを見せる", async ({ page, request }) => {
  await register(request, "未購入の薬", { acquired: false });
  await register(request, "花子の薬");
  await receiveHandbook(request, []);
  await page.goto("/prescriptions/1");
  await expect(main(page)).toContainText("未購入の薬");
  await expect(main(page).getByRole("switch")).toHaveCount(0);
  await page.goto("/prescriptions/2");
  await expect(main(page)).toContainText("花子の薬");
  await expect(main(page)).not.toContainText("残り");
});

test("記録の一部を選んで共有し、直してからやめる", async ({ page, request }) => {
  await register(request, "見せる薬");
  await register(request, "見せない薬");
  await page.goto("/account/shares");
  await expect(main(page)).toContainText("共有している相手はいません");
  await page.getByRole("button", { name: "共有を足す" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("相手のログイン名").fill("unknown");
  const [whole, selected] = [dialog.getByRole("radio").nth(0), dialog.getByRole("radio").nth(1)];
  await expect(whole).toBeChecked();
  await selected.check();
  // 何も選ばずに保存すると、送らずに知らせる。
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.locator("summary").filter({ hasText: "記録" }).click();
  await dialog.getByRole("checkbox", { name: /見せる薬/ }).check();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  // 金額や残量は、選ばなければ見せない。
  for (const item of ["病気・症状", "金額", "服薬の予定と記録", "残量", "メモ"]) {
    await expect(levelOf(dialog, item, "見せない")).toBeChecked();
  }
  await expect(levelOf(dialog, "処方の内容", "見せる")).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "記録の削除も許す" })).not.toBeChecked();
  await levelOf(dialog, "残量", "見せる").check();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("相手のログイン名").fill("hanako");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const item = main(page).getByRole("listitem").filter({ hasText: "hanako" });
  await expect(item).toContainText("処方の内容、残量");
  await expect(item).not.toContainText("メモ");
  await expect(item).not.toContainText("編集できる");
  const { shares } = await (await request.get(`${API}/shares`)).json();
  expect(shares).toMatchObject([
    {
      ...{ loginName: "hanako", whole: false, prescriptionIds: [1], conditionIds: [], institutionIds: [] },
      permissions: { content: "view", stock: "view", schedule: "none", payments: "none", note: "none" },
      deletable: false,
    },
  ]);

  await item.getByRole("button", { name: "hanako への共有を直す" }).click();
  await expect(selected).toBeChecked();
  await expect(dialog.getByLabel("相手のログイン名")).toHaveCount(0);
  await whole.check();
  await dialog.getByLabel(/^期限/).fill("2026-04-30");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(item).toContainText("2026年4月30日(木) まで");
  const changed = await (await request.get(`${API}/shares`)).json();
  // 手帳のすべてに変えたら、選んでいた記録は残さない。
  expect(changed.shares).toMatchObject([{ whole: true, prescriptionIds: [], expiresOn: "2026-04-30" }]);

  await item.getByRole("button", { name: "hanako への共有を直す" }).click();
  await dialog.getByRole("button", { name: "共有をやめる" }).click();
  await expect(main(page)).toContainText("共有している相手はいません");
});

test("編集と削除を許す。使えない組み合わせは選べない", async ({ page, request }) => {
  await page.goto("/account/shares");
  await page.getByRole("button", { name: "共有を足す" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("相手のログイン名").fill("hanako");
  // メモは内容と一緒に直すので、内容を見せるだけの間は、編集を選べない。
  await expect(levelOf(dialog, "メモ", "編集")).toHaveCount(0);
  await expect(levelOf(dialog, "残量", "編集")).toHaveCount(1);
  await levelOf(dialog, "処方の内容", "編集").check();
  // 用法を直すために、予定も見せるようになる。
  await expect(levelOf(dialog, "服薬の予定と記録", "見せる")).toBeChecked();
  await expect(levelOf(dialog, "服薬の予定と記録", "見せない")).toHaveCount(0);
  await expect(dialog).toContainText("新しい記録を足すこともできます");
  await dialog.getByLabel("この日から").fill("2026-04-01");
  await expect(dialog).toContainText("新しい記録を足せるのは");
  await levelOf(dialog, "メモ", "編集").check();
  // 内容を見せるだけに戻すと、メモの編集も、見せるだけに戻る。
  await levelOf(dialog, "処方の内容", "見せる").check();
  await expect(levelOf(dialog, "メモ", "見せる")).toBeChecked();
  await levelOf(dialog, "処方の内容", "編集").check();
  await dialog.getByRole("checkbox", { name: "記録の削除も許す" }).check();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const item = main(page).getByRole("listitem").filter({ hasText: "hanako" });
  await expect(item).toContainText("見せる項目: 処方の内容、服薬の予定と記録、メモ");
  await expect(item).toContainText("編集できる項目: 処方の内容");
  await expect(item).toContainText("記録を削除できます");
  const { shares } = await (await request.get(`${API}/shares`)).json();
  expect(shares).toMatchObject([
    { permissions: { content: "edit", schedule: "view", note: "view", payments: "none" }, deletable: true },
  ]);

  // 直すときは、前に選んだものから始まる。
  await item.getByRole("button", { name: "hanako への共有を直す" }).click();
  await expect(levelOf(dialog, "処方の内容", "編集")).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "記録の削除も許す" })).toBeChecked();
});

test("共有を足すには、本人確認が要る", async ({ page, request }) => {
  await setDummy(request, { verified: false });
  await page.goto("/account/shares");
  await page.getByRole("button", { name: "共有を足す" }).click();
  const form = page.getByRole("dialog", { name: "共有を足す" });
  const confirmation = page.getByRole("dialog", { name: "本人確認" });
  await form.getByLabel("相手のログイン名").fill("hanako");
  await form.getByRole("button", { name: "保存", exact: true }).click();
  // やめると共有されず、入れた値は残る。
  await confirmation.getByRole("button", { name: "閉じる" }).click();
  await expect(form.getByRole("alert")).toContainText("本人確認が必要です");
  await form.getByRole("button", { name: "保存", exact: true }).click();
  await confirmation.getByLabel("パスワード").fill("dummy long password");
  await confirmation.getByRole("button", { name: "確認する" }).click();
  await expect(form).toHaveCount(0);
  await expect(main(page).getByRole("listitem")).toContainText("hanako");
});

test("受けた共有に表示名を付け、要らなくなったら外す", async ({ page, request }) => {
  await register(request, "花子の薬");
  await receiveHandbook(request, []);
  await page.goto("/account/handbooks");
  await page.getByRole("button", { name: "hanako の表示名を変える" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("表示名").fill("母");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("heading", { name: "母 の手帳" })).toBeVisible();
  await expect(main(page)).toContainText("ログイン名: hanako");

  // 空にすると、ログイン名に戻る。
  await page.getByRole("button", { name: "母 の表示名を変える" }).click();
  await dialog.getByLabel("表示名").fill("");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("heading", { name: "hanako の手帳" })).toBeVisible();

  await page.locator("summary").click();
  const leave = page.getByRole("button", { name: "hanako の共有を外す" });
  await expect(leave).toBeDisabled();
  await page.getByRole("checkbox", { name: "見られなくなることを確認しました" }).check();
  await leave.click();
  await expect(main(page)).toContainText("受けている共有はありません");
  await page.goto("/");
  await expect(switcher(page)).toHaveCount(0);
});

test("手帳の名前が長くても、狭い画面からはみ出さない", async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await register(request, "花子の薬");
  await receiveHandbook(request, ["schedule", "stock"], { name: "長".repeat(50), timeZone: "Asia/Tokyo" });
  for (const path of ["/", "/today/7", "/prescriptions/shared/7", "/prescriptions/1", "/account/handbooks"]) {
    await page.goto(path);
    await expect(main(page)).toContainText("長長");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});

test("共有を直した直後に開き直して保存しても、やめた許可が戻らない", async ({ page, request }) => {
  await page.goto("/account/shares");
  await page.getByRole("button", { name: "共有を足す" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("相手のログイン名").fill("hanako");
  await levelOf(dialog, "残量", "見せる").check();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const edit = main(page).getByRole("listitem").filter({ hasText: "hanako" }).getByRole("button");
  await edit.click();
  await slowReload(page, "/shares");
  await levelOf(dialog, "残量", "見せない").check();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await edit.click();
  await levelOf(dialog, "メモ", "見せる").check();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const { shares } = await (await request.get(`${API}/shares`)).json();
  expect(shares).toMatchObject([{ permissions: { stock: "none", note: "view" } }]);
});
