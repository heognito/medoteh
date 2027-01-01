import type { Page } from "@playwright/test";
import { expect, setDummy, SINGLE_ACCOUNT, test } from "./dummy.ts";

/** 分類ごとに、中から開けるほかの画面。並びは画面の順と同じにする。 */
const GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ["表示", []],
  ["時刻", ["服用の時刻"]],
  ["薬の残量", []],
  ["通知", ["メールサーバー"]],
  ["共有", ["記録を共有する", "受けた共有"]],
  ["薬の入力", ["単位", "よく使う用法"]],
  ["実験的な機能", ["用法の AI 自動判別"]],
  [
    "アカウント",
    [
      "パスワードを変える",
      "2 要素認証",
      "パスキー",
      "復旧コード",
      "ログイン中の端末",
      "操作の履歴",
      "アカウントを削除する",
    ],
  ],
  ["サーバー", ["利用者の管理"]],
  ["システム", ["ライセンス"]],
];

/** ない画面の見出し。 */
const NOT_FOUND = "見つかりませんでした";

const links = (page: Page) => page.getByRole("main").getByRole("listitem").getByRole("link");
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const back = (page: Page) => page.getByRole("link", { name: "前の画面に戻る" });

test("分類から、すべての設定の画面を開き、1 つ上に戻れる", async ({ page, request }) => {
  await setDummy(request, { recovery_code_required: true });
  await page.goto("/account");
  await expect(links(page)).toHaveText(GROUPS.map(([name]) => name));
  for (const [group, items] of GROUPS) {
    await page.getByRole("main").getByRole("list").getByRole("link", { name: group, exact: true }).click();
    await expect(back(page)).toBeVisible();
    await expect(title(page)).toHaveText(group);
    if (items.length > 0) await expect(links(page)).toHaveText([...items]);
    for (const item of items) {
      await links(page).filter({ hasText: item }).click();
      // 実験的な機能の画面だけは、見出しにそのことを書き添えている。
      await expect(title(page)).toContainText(item);
      await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
      await back(page).click();
      await expect(title(page)).toHaveText(group);
    }
    await back(page).click();
    await expect(title(page)).toHaveText("アカウント");
    await expect(links(page)).toHaveCount(GROUPS.length);
  }
});

test("端末の「戻る」でも 1 つ上に戻り、読み込み直しても同じ画面が開く", async ({ page }) => {
  await page.goto("/account");
  await links(page).filter({ hasText: "アカウント" }).click();
  await links(page).filter({ hasText: "操作の履歴" }).click();
  await expect(title(page)).toHaveText("操作の履歴");
  await page.reload();
  await expect(title(page)).toHaveText("操作の履歴");
  await page.goBack();
  await expect(links(page).filter({ hasText: "操作の履歴" })).toBeVisible();
  await page.goBack();
  await expect(links(page)).toHaveCount(GROUPS.length);
});

test("見せ方を選ぶと、アカウントに残る", async ({ page }) => {
  await page.goto("/account/display");
  await expect(page.getByRole("radio", { name: "分類から選ぶ" })).toBeChecked();
  await page.getByText("すべて並べる").click();
  await expect(page.getByRole("radio", { name: "すべて並べる" })).toBeChecked();

  await page.goto("/account");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(GROUPS.map(([name]) => name));
  // どの設定からも、分類の画面を通らずに戻る。
  for (const name of ["単位", "利用者の管理"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(title(page)).toHaveText(name);
    await back(page).click();
    await expect(page).toHaveURL("/account");
  }

  // 階層に戻すと、操作していた欄のある画面に移る。
  await page.getByText("分類から選ぶ").click();
  await expect(page).toHaveURL("/account/display");
  await expect(page.getByRole("radio", { name: "分類から選ぶ" })).toBeChecked();
  await back(page).click();
  await expect(links(page)).toHaveCount(GROUPS.length);
});

test("使えない項目と、ない分類は開けない", async ({ page, request }) => {
  await page.goto("/account/account");
  await expect(page.getByRole("link", { name: "操作の履歴" })).toBeVisible();
  await expect(page.getByRole("link", { name: "復旧コード" })).toHaveCount(0);
  for (const path of ["account/recovery", "account/unknown", "unknown"]) {
    await page.goto(`/account/${path}`);
    await expect(title(page)).toHaveText(NOT_FOUND);
  }
  await setDummy(request, { display: SINGLE_ACCOUNT });
  await page.goto("/account");
  await expect(page.getByRole("region", { name: "操作の履歴" })).toBeVisible();
  await expect(page.getByRole("region", { name: "復旧コード" })).toHaveCount(0);
});

test("管理者でない人には、サーバーの分類を見せない", async ({ page, request }) => {
  await setDummy(request, { is_admin: false });
  await page.goto("/account");
  await expect(links(page)).toHaveText(GROUPS.map(([name]) => name).filter((name) => name !== "サーバー"));
  await page.goto("/account/server");
  await expect(title(page)).toHaveText(NOT_FOUND);
  await page.goto("/account/system");
  await expect(page.getByText("medoteh v1.2.3")).toBeVisible();
});

test("分類の画面でも、欄が縦に伸びない", async ({ page, request }) => {
  await request.put("http://127.0.0.1:3101/api/v1/account/stock", { data: { manual: true, overdueMinutes: 120 } });
  await page.goto("/account/stock");
  const select = page.getByLabel("「飲んだ」の押し忘れを知らせるまでの時間");
  await select.waitFor();
  expect((await select.boundingBox())!.height).toBeLessThan(60);

  await page.goto("/account/time");
  const zone = (await page.getByRole("button", { name: /^タイムゾーン/ }).boundingBox())!;
  const next = (await page.getByRole("switch").boundingBox())!;
  expect(next.y - (zone.y + zone.height)).toBeLessThan(60);
});
