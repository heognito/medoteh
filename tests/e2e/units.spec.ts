import { expect, slowReload, test } from "./dummy.ts";

test("自分の単位を足し、直してから消す", async ({ page }) => {
  await page.goto("/account/medicines");
  await page.getByRole("link", { name: "単位" }).click();
  await expect(page.getByRole("heading", { name: "よく使う単位" })).toBeVisible();
  // 初めからある単位は変えられない。
  await expect(page.getByRole("button", { name: /を修正/ })).toHaveCount(0);

  const add = page.getByRole("button", { name: "単位を追加" });
  const dialog = page.getByRole("dialog");
  await add.click();
  await dialog.getByLabel("単位の名前").fill("錠");
  await dialog.getByRole("radio", { name: "さじ" }).check();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("同じ名前の単位がすでにあります");
  await dialog.getByLabel("単位の名前").fill("さじ");
  await dialog.getByRole("button", { name: "保存する" }).click();
  // 閉じた後は、開く前の場所から操作を続けられる。
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
  const own = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "さじ を修正" }) });
  await expect(own.locator("svg")).toHaveAttribute("data-icon", "spoon");

  await page.getByRole("button", { name: "さじ を修正" }).click();
  await expect(dialog.getByRole("radio", { name: "さじ" })).toBeChecked();
  await dialog.getByLabel("単位の名前").fill("杯");
  await dialog.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "杯 を修正" }).click();
  await dialog.getByRole("button", { name: "この単位を消す" }).click();
  await expect(page.getByRole("heading", { name: "自分の単位" })).toHaveCount(0);
});

test("薬の単位を一覧から選び、その場で自分の単位も足す", async ({ page }) => {
  await page.goto("/prescriptions/new");
  await page.getByLabel("調剤日").fill("2026-04-02");
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await page.getByLabel("薬の名前").fill("テスト水薬");

  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "単位 錠" }).click();
  await expect(dialog.getByRole("button", { name: "錠" })).toHaveAttribute("aria-current", "true");
  await dialog.getByRole("button", { name: "mL" }).click();
  await page.getByRole("button", { name: "単位 mL" }).click();
  await dialog.getByRole("button", { name: "単位を追加" }).click();
  await dialog.getByLabel("単位の名前").fill("さじ");
  await dialog.getByRole("radio", { name: "さじ" }).check();
  await dialog.getByLabel("単位の名前").press("Enter");

  // 単位を保存しても、後ろの記録のフォームは送信されず、入れた値も残る。
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "単位 さじ" })).toBeFocused();
  await expect(page.getByLabel("薬の名前")).toHaveValue("テスト水薬");
  // 用法の量にも、選んだ単位の名前が付く。
  await page.getByRole("button", { name: /^用法/ }).click();
  await dialog.getByRole("checkbox", { name: "起床時" }).check();
  await dialog.getByRole("group", { name: "1 回の量（さじ）" }).getByRole("textbox").fill("3");
  await dialog.getByRole("button", { name: "決める" }).click();
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("3 さじ", { exact: true })).toBeVisible();
  const item = page.getByRole("listitem").filter({ hasText: "テスト水薬" });
  await expect(item.locator("svg").first()).toHaveAttribute("data-icon", "spoon");
});

test("単位を直した直後に開き直しても、直した内容から始まる", async ({ page }) => {
  await page.goto("/account/units");
  await page.getByRole("button", { name: "単位を追加" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("単位の名前").fill("さじ");
  await dialog.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "さじ を修正" }).click();
  await slowReload(page, "/units");
  await dialog.getByRole("radio", { name: "さじ" }).check();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "さじ を修正" }).click();
  await expect(dialog.getByRole("radio", { name: "さじ" })).toBeChecked();
});
