import { expect, slowReload, test } from "./dummy.ts";

test("生活の時刻と間隔を変えると、飲む時刻も変わる", async ({ page }) => {
  await page.goto("/account/time");
  await page.getByRole("link", { name: "服用の時刻" }).click();
  await expect(page.getByRole("button", { name: "朝食後 8:00" })).toBeVisible();
  await expect(page.getByRole("button", { name: "食間（夕） 20:30" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "食直後" })).toHaveValue("0");

  await page.getByLabel("朝食", { exact: true }).fill("07:00");
  await page.getByRole("combobox", { name: "食前" }).selectOption("1 時間前");
  await expect(page.getByRole("button", { name: "朝食後 7:30" })).toBeVisible();
  await expect(page.getByRole("button", { name: "朝食前 6:00" })).toBeVisible();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("status")).toHaveText("保存しました");
  await page.reload();
  await expect(page.getByRole("button", { name: "朝食後 7:30" })).toBeVisible();

  // 時刻のないまま保存させない。
  await page.getByLabel("昼食", { exact: true }).fill("");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByLabel("昼食", { exact: true })).toBeFocused();
});

test("1 か所の時刻だけを変え、計算した時刻に戻す", async ({ page }) => {
  await page.goto("/account/timings");
  await page.getByRole("button", { name: "朝食後 8:00" }).click();
  const dialog = page.getByRole("dialog", { name: "朝食後" });
  await dialog.getByLabel("時刻").fill("08:15");
  await dialog.getByRole("button", { name: "決める" }).click();
  const changed = page.getByRole("button", { name: "朝食後 8:15、個別に決めた時刻" });
  // ダイアログで決めただけでは、設定全体を保存しない。
  await expect(page.getByRole("status")).toHaveCount(0);
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  await page.reload();
  // 個別に決めた時刻は、朝食の時刻を変えても動かない。
  await page.getByLabel("朝食", { exact: true }).fill("07:00");
  await expect(page.getByRole("button", { name: "朝食前 6:30" })).toBeVisible();
  await changed.click();
  await dialog.getByRole("button", { name: "計算した時刻 7:30 に戻す" }).click();
  await expect(page.getByRole("button", { name: "朝食後 7:30" })).toBeVisible();
});

test("自分の時刻を足し、直してから消す", async ({ page }) => {
  await page.goto("/account/timings");
  // 保存していない生活の時刻は、自分の時刻を足しても失われない。
  await page.getByLabel("起床", { exact: true }).fill("05:00");
  await page.getByRole("button", { name: "時刻を追加" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("時刻の名前").fill("通勤前");
  await dialog.getByLabel("時刻", { exact: true }).fill("07:45");
  await dialog.getByRole("radio", { name: "かばん" }).check();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(dialog).toHaveCount(0);
  const item = page.getByRole("listitem").filter({ hasText: "通勤前" });
  await expect(item).toContainText("7:45");
  await expect(item.locator("svg")).toHaveAttribute("data-icon", "bag");
  await expect(page.getByLabel("起床", { exact: true })).toHaveValue("05:00");

  await page.getByRole("button", { name: "時刻を追加" }).click();
  await dialog.getByLabel("時刻の名前").fill("通勤前");
  await dialog.getByLabel("時刻", { exact: true }).fill("08:00");
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("同じ名前の時刻がすでにあります");
  await dialog.getByRole("button", { name: "閉じる" }).click();

  await page.getByRole("button", { name: "通勤前 を修正" }).click();
  await dialog.getByLabel("時刻", { exact: true }).fill("07:50");
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(item).toContainText("7:50");
  await page.getByRole("button", { name: "通勤前 を修正" }).click();
  await dialog.getByRole("button", { name: "この時刻を消す" }).click();
  await expect(item).toHaveCount(0);
});

test("0 時を過ぎる時刻を、1 日の終わりの設定まで前の日の分とする", async ({ page }) => {
  await page.goto("/account/timings");
  const dayEnd = page.getByLabel("1 日の終わり");
  await expect(dayEnd).toHaveValue("25:00");
  await page.getByLabel("夕食", { exact: true }).fill("23:30");
  await expect(page.getByRole("button", { name: "夕食後 24:00" })).toBeVisible();
  // 終わりを過ぎる時刻は、時刻を動かさずに、次の日の分とする。
  await expect(page.getByRole("button", { name: "食間（夕） 1:30" })).toBeVisible();
  await dayEnd.selectOption("25:30（翌日の 1:30）");
  await expect(page.getByRole("button", { name: "食間（夕） 25:30" })).toBeVisible();

  const bedtime = page.getByLabel("就寝", { exact: true });
  await bedtime.fill("01:00");
  await expect(page.getByText("前の日の 25:00 として扱います")).toBeVisible();
  // 早起きの人の時刻は、必ずその日の朝のものとする。
  await page.getByLabel("起床", { exact: true }).fill("00:30");
  await expect(page.getByText("として扱います")).toHaveCount(1);
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  await page.reload();
  await expect(dayEnd).toHaveValue("25:30");
  await expect(bedtime).toHaveValue("01:00");
  await dayEnd.selectOption("24:30（翌日の 0:30）");
  await expect(page.getByText("として扱います")).toHaveCount(0);
});

test("自分の時刻を直した直後に開き直しても、直した内容から始まる", async ({ page }) => {
  await page.goto("/account/timings");
  await page.getByRole("button", { name: "時刻を追加" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("時刻の名前").fill("通勤前");
  await dialog.getByLabel("時刻", { exact: true }).fill("07:45");
  await dialog.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "通勤前 を修正" }).click();
  await slowReload(page, "/timings");
  await dialog.getByLabel("時刻", { exact: true }).fill("07:50");
  await dialog.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "通勤前 を修正" }).click();
  await expect(dialog.getByLabel("時刻", { exact: true })).toHaveValue("07:50");
});
