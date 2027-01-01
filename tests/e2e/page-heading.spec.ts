import { expect, test } from "./dummy.ts";

/** 読み込みの途中と失敗を試す画面。`api` は、その画面が最初に読む API。 */
const SCREENS = [
  { path: "/", api: "/today", heading: "今日", back: null },
  { path: "/prescriptions/1", api: "/prescriptions/1", heading: "記録", back: "/prescriptions" },
  { path: "/prescriptions/1/edit", api: "/prescriptions/1", heading: "記録の修正", back: "/prescriptions/1" },
] as const;

for (const { path, api, heading, back } of SCREENS) {
  test(`${path} は、読み込み中と失敗したときにも、見出しと戻り先を出す`, async ({ page }) => {
    let release = () => {};
    const waiting = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/v1${api}`, async (route) => {
      await waiting;
      await route.fulfill({ status: 500, json: { error: { code: "internal" } } });
    });
    const expectHeading = async () => {
      await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
      if (back) await expect(page.getByRole("link", { name: "前の画面に戻る" })).toHaveAttribute("href", back);
    };
    await page.goto(path);
    await expect(page.getByText("読み込んでいます")).toBeVisible();
    await expectHeading();
    release();
    await expect(page.getByRole("button", { name: "もう一度試す" })).toBeVisible();
    await expectHeading();
  });
}

test("ない記録と、見られない手帳からは、一覧に戻れる", async ({ page }) => {
  for (const path of ["/prescriptions/999", "/prescriptions/shared/999"]) {
    await page.goto(path);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("見つかりませんでした");
    // 読み直しても出てこないので、試すボタンは出さない。
    await expect(page.getByRole("button", { name: "もう一度試す" })).toHaveCount(0);
    await page.getByRole("link", { name: "前の画面に戻る" }).click();
    await expect(page).toHaveURL("/prescriptions");
  }
});
