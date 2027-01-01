import { expect, test } from "./dummy.ts";

test("システムの分類からライセンスの一覧を開き、文を読む", async ({ page }) => {
  await page.goto("/account/system");
  await expect(page.getByText("medoteh v1.2.3")).toBeVisible();
  await page.getByRole("link", { name: "ライセンス" }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "このアプリ",
    "ライブラリ",
    "Next.js に組み込まれたもの",
    "Debian のパッケージ",
  ]);

  await page.getByRole("link", { name: /^medoteh/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("medoteh");
  await expect(page.getByRole("region", { name: "LICENSE" })).toContainText("medoteh の文");
  await expect(page.getByRole("link", { name: "配布元を開く" })).toHaveCount(0);
  await page.getByRole("link", { name: "前の画面に戻る" }).click();

  // 標準の文で代えたことを、本物の文と取り違えないように伝える。
  await page.getByRole("link", { name: /^sample-library/ }).click();
  await expect(page.getByText(/標準の文を表示しています/)).toBeVisible();
  const source = page.getByRole("link", { name: "配布元を開く" });
  await expect(source).toHaveAttribute("href", "https://example.com/source");
  await expect(source).toHaveAttribute("rel", "noreferrer");
  await page.getByRole("link", { name: "前の画面に戻る" }).click();

  await page.getByRole("link", { name: /^unknown-part/ }).click();
  await expect(page.getByText("ライセンスの名前の記載なし")).toBeVisible();
  await expect(page.getByText("配布元のパッケージに、ライセンスの文が入っていません。")).toBeVisible();
});

test("ないライセンスを開いたら、見つからないと伝える", async ({ page }) => {
  await page.goto("/account/licenses/99");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("見つかりませんでした");
});
