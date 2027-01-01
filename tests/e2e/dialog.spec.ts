import { expect, setDummy, test } from "./dummy.ts";

test("ダイアログの外をダブルタップすると閉じる。1 回や、中のダブルタップでは閉じない", async ({ page }) => {
  await page.goto("/account/dosages");
  const open = page.getByRole("button", { name: "用法を追加" });
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  await page.mouse.click(4, 4);
  await page.waitForTimeout(500);
  await page.mouse.click(4, 4);
  await expect(dialog).toBeVisible();
  // 中の余白は、押した相手が外と同じ `dialog` になる。
  const box = (await dialog.boundingBox())!;
  await page.mouse.dblclick(box.x + 6, box.y + box.height / 2);
  await dialog.getByRole("heading").first().dblclick();
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(500);

  await page.mouse.dblclick(4, 4);
  await expect(dialog).toHaveCount(0);
  await open.click();
  await expect(dialog).toBeVisible();
});

test("指でも、ダイアログの外のダブルタップで閉じる", async ({ page }, { project }) => {
  test.skip(project.name === "pc", "指で操作する端末だけで確かめる");
  await page.goto("/account/units");
  await page.getByRole("button", { name: "単位を追加" }).tap();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.touchscreen.tap(4, 4);
  await page.touchscreen.tap(4, 4);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("本人確認を外のダブルタップで閉じると、操作をやめる", async ({ page, request }) => {
  await setDummy(request, { verified: false });
  await page.goto("/account/notifications");
  const toggle = page.getByRole("switch", { name: "メールで知らせる" });
  await toggle.click();
  await expect(page.getByRole("dialog", { name: "本人確認" })).toBeVisible();
  await page.mouse.dblclick(4, 4);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
});
