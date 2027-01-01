import { codeOriginal, codeRecord, expect, importRecord, setDummy, test } from "./dummy.ts";

test("記録から QR の原文を開き、画面に欄がない項目と元の文字を見る", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()], original: codeOriginal });
  await importRecord(request);
  await page.goto("/prescriptions/1");
  await page.getByRole("link", { name: "QR の原文を見る" }).click();
  await expect(page.getByRole("heading", { name: "QR の原文", level: 1 })).toBeVisible();

  const section = (title: string) =>
    page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(section("患者")).toContainText("生年月日1980年1月1日");
  await expect(section("患者の特記")).toContainText("種別アレルギー歴");
  await expect(section("患者の特記")).toContainText("内容乳製品");
  // 見出しの分からない行も、捨てずに見せる。中身はただの文字として扱う。
  await expect(section("その他")).toContainText("999,<b>新しい行</b>");

  const text = page.getByText("JAHISTC08,1");
  await expect(text).toBeHidden();
  await page.getByText("元の文字を表示").click();
  await expect(text).toBeVisible();

  await page.getByRole("link", { name: "戻る" }).click();
  await expect(page).toHaveURL("/prescriptions/1");
});

test("手で入力した記録には、原文を見るリンクを出さない", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()] });
  await importRecord(request, "manual");
  await page.goto("/prescriptions/1");
  await expect(page.getByRole("button", { name: "ごみ箱に入れる" })).toBeVisible();
  await expect(page.getByRole("link", { name: "QR の原文を見る" })).toHaveCount(0);
  // URL を直接開いても、記録がないときと同じになる。
  await page.goto("/prescriptions/1/original");
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
});
