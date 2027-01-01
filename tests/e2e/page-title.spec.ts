import { expect, setDummy, test } from "./dummy.ts";

test("画面ごとに、タブの名前が変わる", async ({ page, request }) => {
  await setDummy(request, { is_admin: true });
  for (const [path, title] of [
    ["/", "今日"],
    ["/prescriptions", "記録"],
    ["/prescriptions/new", "記録を追加"],
    ["/trash", "ごみ箱"],
    ["/account/stock", "薬の残量"],
    ["/account/account/password", "パスワードを変える"],
    ["/account/units", "単位"],
    ["/users", "利用者の管理"],
    ["/nothing-here", "見つかりませんでした"],
  ]) {
    await page.goto(path!);
    await expect(page).toHaveTitle(`${title} - medoteh`);
  }
});

test("画面を移ると、タブの名前も変わる", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "メニュー" }).getByRole("link", { name: "記録" }).click();
  await expect(page).toHaveTitle("記録 - medoteh");
});
