import type { Page } from "@playwright/test";
import { expect, importRecord, setDummy, test } from "./dummy.ts";

/** 入力の次の手順に進む。 */
async function next(page: Page, step: "薬" | "支払額" | "メモ") {
  await page.getByRole("button", { name: `${step}へ進む` }).click();
  await expect(page.getByRole("heading", { name: step, exact: true })).toBeFocused();
}

/** 修正の画面で、手順の一覧から別の手順に移る。 */
const openStep = (page: Page, step: "記録" | "薬") =>
  page.getByRole("list", { name: "登録の手順" }).getByRole("button", { name: step }).click();

test("受診を登録し、後から薬を足す", async ({ page }) => {
  await page.goto("/prescriptions");
  await page.getByRole("link", { name: "記録を追加" }).click();
  await page.getByLabel("受診日").fill("2026-04-01");
  await page.getByLabel("医療機関").fill("テスト病院");
  await page.getByLabel("病気・症状 1").fill("花粉症");
  await next(page, "薬");
  await page.getByLabel("薬の名前").fill("テスト薬 A");
  await page.getByLabel("日数").fill("7");
  await next(page, "支払額");
  await page.getByLabel("病院での支払額（円）").fill("1200");
  await page.getByLabel("薬局での支払額（円）").fill("0");
  await page.getByRole("button", { name: "保存する" }).click();

  await expect(page.getByRole("heading", { name: "受診" })).toBeVisible();
  await expect(page.getByText("花粉症")).toBeVisible();
  // 0 円は、未入力と区別して表示する。
  await expect(page.getByText("0 円", { exact: true })).toBeVisible();
  await expect(page.getByText("1,200 円")).toHaveCount(2);
  await expect(page.getByText("7 日分")).toBeVisible();

  await page.getByRole("link", { name: "修正する" }).click();
  await openStep(page, "薬");
  // 保存した薬は消せない。足した薬だけを取り消せる。
  await expect(page.getByRole("button", { name: "取り消す" })).toHaveCount(0);
  await page.getByRole("button", { name: "薬を追加" }).click();
  await expect(page.getByRole("button", { name: "取り消す" })).toHaveCount(1);
  await page.getByLabel("薬の名前").fill("テスト薬 B");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("heading", { name: "テスト薬 B" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "後から追加" })).toContainText("テスト薬 B");
});

test("前に使った名前の候補を、右端のボタンで開いて選べる", async ({ page, request }) => {
  await page.goto("/prescriptions/new");
  // 候補がなければ、押しても何も出ないボタンを見せない。
  await expect(page.getByLabel("医療機関")).toBeVisible();
  await expect(page.getByRole("button", { name: "候補を開く" })).toHaveCount(0);

  await importRecord(request, "manual");
  await page.reload();
  await page.getByLabel("医療機関").fill("書きかけ");
  await page.getByRole("button", { name: "候補を開く" }).click();
  // 書きかけの文字に合わない候補も、すべて見せる。
  await page.getByRole("dialog", { name: "医療機関" }).getByRole("button", { name: "見本病院" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("医療機関")).toHaveValue("見本病院");
  // 候補にない名前も、そのまま入れられる。
  await page.getByLabel("医療機関").fill("新しい病院");
  await expect(page.getByLabel("医療機関")).toHaveValue("新しい病院");
});

test("縦に長い画面でも、候補を開くボタンを欄の中に置く", async ({ page, request }) => {
  // 3 つの欄のすべてに候補が出る記録にする。
  const names = { hospital: "見本病院", pharmacy: "見本薬局", conditions: ["見本の症状"] };
  const empty = { visitedOn: null, hospitalPaidYen: null, pharmacyPaidYen: null, note: "", medications: [] };
  const record = { kind: "visit", dispensedOn: "2026-04-01", ...names, ...empty };
  await request.post("http://127.0.0.1:3101/api/v1/prescriptions", { data: record });
  // 欄をすべて並べても高さが余る大きさにする。余りを欄に分けると、ボタンだけが下に離れる。
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto("/prescriptions/new");
  const openers = page.getByRole("button", { name: "候補を開く" });
  await expect(openers).toHaveCount(3);
  for (const [index, label] of ["医療機関", "薬局", "病気・症状 1"].entries()) {
    const opener = (await openers.nth(index).boundingBox())!;
    const field = (await page.getByLabel(label, { exact: true }).boundingBox())!;
    expect.soft(opener.y, label).toBeGreaterThanOrEqual(field.y);
    expect.soft(opener.y + opener.height, label).toBeLessThanOrEqual(field.y + field.height);
    expect.soft(opener.x + opener.width, label).toBeLessThanOrEqual(field.x + field.width);
  }
});

test("1 回の受診に、処方薬と市販薬を混ぜて登録する", async ({ page }) => {
  await page.goto("/prescriptions/new");
  await page.getByLabel("受診日").fill("2026-04-01");
  await next(page, "薬");
  await page.getByLabel("薬の名前").fill("テスト処方薬");
  // 店と購入日の欄は、市販薬だけに出す。
  await expect(page.getByLabel("買った店")).toHaveCount(0);
  await page.getByRole("button", { name: "薬を追加" }).click();
  await page.getByRole("radio", { name: "市販薬" }).check();
  await page.getByLabel("薬の名前").fill("テスト市販薬");
  await page.getByLabel("買った店").fill("テストドラッグ");
  await page.getByLabel("購入日").fill("2026-04-03");
  await page.getByLabel("市販薬の支払額（円）").fill("980");
  await next(page, "支払額");
  await page.getByLabel("薬局での支払額（円）").fill("500");
  await page.getByRole("button", { name: "保存する" }).click();

  await expect(page.getByRole("heading", { name: "テスト処方薬" })).toBeVisible();
  await expect(page.getByText("テストドラッグ")).toBeVisible();
  await expect(page.getByText("1,480 円")).toBeVisible();

  // 市販薬を処方薬に直すと、画面から消えた項目は残らない。
  await page.getByRole("link", { name: "修正する" }).click();
  await openStep(page, "薬");
  await page.getByRole("button", { name: "テスト市販薬 を修正" }).click();
  await expect(page.getByLabel("買った店")).toHaveValue("テストドラッグ");
  await page.getByRole("radio", { name: "処方薬" }).check();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("heading", { name: "テスト処方薬" })).toBeVisible();
  await expect(page.getByText("テストドラッグ")).toHaveCount(0);
});

test("自己購入では、次の薬に店と購入日を引き継ぐ", async ({ page }) => {
  await page.goto("/prescriptions/new");
  await page.getByRole("radio", { name: "自己購入" }).check();
  await next(page, "薬");
  // 市販薬しか入れられないので、薬の種類は選ばせない。
  await expect(page.getByRole("radio", { name: "市販薬" })).toHaveCount(0);
  await page.getByLabel("薬の名前").fill("テスト市販薬 A");
  await page.getByLabel("買った店").fill("テストドラッグ");
  await page.getByLabel("購入日").fill("2026-04-03");
  await page.getByRole("button", { name: "薬を追加" }).click();
  await expect(page.getByLabel("買った店")).toHaveValue("テストドラッグ");
  await expect(page.getByLabel("購入日")).toHaveValue("2026-04-03");
  await page.getByLabel("薬の名前").fill("テスト市販薬 B");
  await next(page, "メモ");
  await page.getByRole("button", { name: "保存する" }).click();

  await expect(page.getByRole("heading", { name: "自己購入" })).toBeVisible();
  await page.getByRole("link", { name: "記録", exact: true }).click();
  await expect(page.getByRole("heading", { name: "2026年4月" })).toBeVisible();
  await expect(page.getByRole("link", { name: /2026年4月3日\(金\)\s*自己購入、テストドラッグ/ })).toBeVisible();
});

test("未購入の市販薬を登録し、購入済に切り替える", async ({ page }) => {
  await page.goto("/prescriptions/new");
  await page.getByRole("radio", { name: "自己購入" }).check();
  await expect(page.getByLabel("医療機関")).toHaveCount(0);
  await next(page, "薬");
  await page.getByLabel("薬の名前").fill("テスト市販薬");
  await page.getByLabel("購入済").uncheck();
  await next(page, "メモ");
  // 未購入なら、日付がなくても登録できる。
  await page.getByRole("button", { name: "保存する" }).click();

  const acquired = page.getByRole("switch", { name: "テスト市販薬 は購入済" });
  await expect(acquired).not.toBeChecked();
  await page.getByRole("link", { name: "記録", exact: true }).click();
  await expect(page.getByText("未購入")).toBeVisible();

  await page.getByRole("link", { name: /テスト市販薬/ }).click();
  await acquired.click();
  await expect(acquired).toBeChecked();
  await page.getByRole("link", { name: "記録", exact: true }).click();
  await expect(page.getByText("テスト市販薬")).toBeVisible();
  await expect(page.getByText("未購入")).toHaveCount(0);
});

test("記録をごみ箱に入れ、元に戻してから完全に消す", async ({ page, request }) => {
  await page.goto("/prescriptions/new");
  await page.getByLabel("受診日").fill("2026-04-01");
  await next(page, "薬");
  await page.getByLabel("薬の名前").fill("消す薬");
  await next(page, "支払額");
  await page.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "ごみ箱に入れる" }).click();
  await expect(page.getByText("まだ記録がありません")).toBeVisible();

  await page.getByRole("link", { name: "ごみ箱" }).click();
  await expect(page.getByText("2026年5月1日 に完全に消えます")).toBeVisible();
  await page.getByRole("button", { name: "消す薬 を元に戻す" }).click();
  await expect(page.getByText("ごみ箱は空です")).toBeVisible();
  await page.getByRole("link", { name: "記録", exact: true }).click();
  await page.getByRole("link", { name: /消す薬/ }).click();
  await page.getByRole("button", { name: "ごみ箱に入れる" }).click();

  // 完全に消すには、確認の印と本人確認の両方が要る。
  await setDummy(request, { verified: false });
  await page.getByRole("link", { name: "ごみ箱" }).click();
  await page.getByText("完全に消す", { exact: true }).first().click();
  const purge = page.getByRole("button", { name: "消す薬 を完全に消す" });
  await expect(purge).toBeDisabled();
  await page.getByLabel("元に戻せないことを確認しました").check();
  await purge.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("パスワード").fill("dummy long password");
  await dialog.getByRole("button", { name: "確認する" }).click();
  await expect(page.getByText("ごみ箱は空です")).toBeVisible();
});

test("入力の手順は、必要な欄を埋めるまで先に進めない", async ({ page }) => {
  await page.goto("/prescriptions/new");
  const steps = page.getByRole("list", { name: "登録の手順" });
  await expect(steps.getByRole("button", { name: "薬" })).toBeDisabled();
  // 受診日も調剤日もなければ、受診の記録にならない。
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await expect(page.getByLabel("薬の名前")).toHaveCount(0);
  await page.getByLabel("調剤日").fill("2026-04-02");
  await next(page, "薬");

  // 薬の名前がないまま前に戻れるが、そこから先の手順へは飛べない。入れた値は残る。
  await page.getByLabel("日数").fill("5");
  await page.getByRole("button", { name: "戻る", exact: true }).click();
  await expect(page.getByLabel("調剤日")).toHaveValue("2026-04-02");
  await expect(steps.getByRole("button", { name: "支払額" })).toBeDisabled();
  await next(page, "薬");
  await expect(page.getByLabel("日数")).toHaveValue("5");
  // 名前のない薬を閉じたままにさせない。
  await page.getByRole("button", { name: "薬を追加" }).click();
  await expect(page.getByLabel("薬の名前")).toHaveCount(1);
  await page.getByLabel("薬の名前").fill("テスト薬");
  await next(page, "支払額");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("2026年4月2日(木)")).toBeVisible();
});
