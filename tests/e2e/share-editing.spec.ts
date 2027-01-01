import type { APIRequestContext, Page } from "@playwright/test";
import { SHARE_ITEMS } from "../../src/domain/sharing.ts";
import { expect, receiveHandbook, setDummy, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 病名、金額、メモのある記録を 1 つ登録する。 */
async function register(request: APIRequestContext) {
  const medication = {
    ...{ id: null, kind: "prescription", name: "花子の薬", dosageForm: "internal", doseAmount: null },
    ...{ unit: { code: "tablet", name: null }, dosage: null, usage: "毎食後", days: 7, totalOverride: "14" },
    ...{ acquired: true, shop: null, purchasedOn: null, paidYen: null, tracking: { firstDoseAt: null } },
  };
  await request.post(`${API}/prescriptions`, {
    data: {
      ...{ kind: "visit", visitedOn: "2026-04-01", dispensedOn: null, hospital: "見本病院", pharmacy: null },
      ...{ conditions: ["花粉症"], hospitalPaidYen: 1200, pharmacyPaidYen: null, note: "秘密のメモ" },
      medications: [medication],
    },
  });
}

const main = (page: Page) => page.getByRole("main");
const save = (page: Page) => page.getByRole("button", { name: "保存する" });
const steps = (page: Page) => page.getByRole("list", { name: "登録の手順" }).getByRole("button");

/** 次に送られる、記録の入力を待つ。 */
const sentBody = async (page: Page, method: "PUT" | "POST") =>
  (await page.waitForRequest((sent) => sent.method() === method && /prescriptions/.test(sent.url()))).postDataJSON();

test("処方の内容だけを編集できる手帳では、見えない項目の欄を出さず、送りもしない", async ({ page, request }) => {
  await register(request);
  await receiveHandbook(request, ["schedule"], { edit: ["content"] });
  await page.goto("/prescriptions/shared/7");
  // 足す許可がなければ、ボタンを出さない。URL を直接開いても、フォームは出ない。
  await expect(main(page).getByRole("link", { name: /花子の薬/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "記録を追加" })).toHaveCount(0);
  await page.goto("/prescriptions/shared/7/new");
  await expect(main(page).getByRole("alert")).toBeVisible();
  await expect(main(page).getByRole("textbox")).toHaveCount(0);

  await page.goto("/prescriptions/1");
  await expect(page.getByRole("button", { name: "ごみ箱に入れる" })).toHaveCount(0);
  await page.getByRole("link", { name: "修正" }).click();
  await expect(main(page)).toContainText("hanako の手帳");
  await expect(steps(page)).toHaveCount(2);
  await expect(page.getByLabel(/病気・症状/)).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
  await page.getByLabel("医療機関").fill("別の病院");
  await steps(page).nth(1).click();
  await expect(page.getByLabel("薬の名前")).toHaveValue("花子の薬");
  await expect(page.getByRole("checkbox", { name: "購入済" })).toHaveCount(0);
  const sent = sentBody(page, "PUT");
  await save(page).click();
  const body = await sent;
  for (const name of ["conditions", "hospitalPaidYen", "pharmacyPaidYen", "note"])
    expect(body).not.toHaveProperty(name);
  expect(body.medications[0]).not.toHaveProperty("paidYen");
  expect(body.medications[0]).toMatchObject({ acquired: true, tracking: null });
  await expect(page).toHaveURL("/prescriptions/1");
  await expect(main(page)).toContainText("別の病院");
});

test("足す薬は、購入済にできなければ、未購入として登録する", async ({ page, request }) => {
  await register(request);
  const newRecord = { edit: ["content" as const], manage: false };
  await receiveHandbook(request, ["schedule"], { edit: ["content"], newRecord });
  await page.goto("/prescriptions/shared/7/new");
  await page.getByLabel("受診日").fill("2026-04-02");
  await page.getByRole("button", { name: /へ進む/ }).click();
  await expect(main(page)).toContainText("「未購入」として登録します");
  await page.getByLabel("薬の名前").fill("足した薬");
  const sent = sentBody(page, "POST");
  await save(page).click();
  expect((await sent).medications).toMatchObject([{ acquired: false, tracking: null }]);
  await expect(main(page)).toContainText("足した薬");
  await expect(main(page)).toContainText("未購入");
});

test("すべてを編集できる手帳に、持ち主の時刻と候補を使って記録を足す", async ({ page, request }) => {
  await register(request);
  // 自分の時刻を使う用法は、持ち主の手帳では選べない。
  const timing = await (
    await request.post(`${API}/timings`, { data: { name: "おやつ", icon: "mug", time: "15:00" } })
  ).json();
  const dosage = { kind: "scheduled", mealRelation: null, dayRule: "daily", weekdays: [] };
  const doses = [{ slot: null, timing: { id: timing.id }, amount: "1" }];
  await request.post(`${API}/dosage-presets`, {
    data: { name: "おやつの薬", icon: "mug", dosage: { ...dosage, doses } },
  });
  await setDummy(request, { shared_times: { morning: "09:15" } });
  const newRecord = { edit: [...SHARE_ITEMS], manage: true };
  const items = SHARE_ITEMS.filter((item) => item !== "content");
  await receiveHandbook(request, items, { name: "母", timeZone: "Asia/Tokyo", edit: SHARE_ITEMS, newRecord });
  await page.goto("/prescriptions/shared/7");
  await page.getByRole("link", { name: "記録を追加" }).first().click();
  await expect(page).toHaveURL("/prescriptions/shared/7/new");
  await expect(main(page)).toContainText("母 の手帳");
  // QR の原文は持ち主だけのものなので、QR からの登録は出さない。
  await expect(page.getByRole("link", { name: /QR/ })).toHaveCount(0);
  await page.getByLabel("受診日").fill("2026-04-02");
  await page.getByRole("button", { name: "候補を開く" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "見本病院" }).click();
  await page.getByRole("button", { name: /へ進む/ }).click();
  await page.getByLabel("薬の名前").fill("足した薬");
  await page.getByRole("button", { name: /用法/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "毎食後" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "おやつの薬" })).toHaveCount(0);
  await expect(dialog.getByRole("checkbox", { name: /おやつ/ })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "時刻を追加" })).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: /朝/ }).check();
  await expect(dialog).toContainText("9:");
  await dialog.getByRole("button", { name: "決める" }).click();
  await page.getByRole("button", { name: /へ進む/ }).click();
  await page.getByLabel("メモ").fill("代わりに登録");
  await save(page).click();
  await expect(main(page)).toContainText("足した薬");
  await expect(main(page)).toContainText("母 の手帳");
  const { prescriptions } = await (await request.get(`${API}/handbooks/7/prescriptions`)).json();
  expect(prescriptions[0]).toMatchObject({ owner: 7, hospital: "見本病院", note: "代わりに登録" });
});

test("ほかの人の記録をごみ箱に入れると、その人の手帳に戻る", async ({ page, request }) => {
  await register(request);
  await receiveHandbook(request, [], { deletable: true });
  await page.goto("/prescriptions/1");
  await expect(page.getByRole("link", { name: "修正" })).toHaveCount(0);
  await expect(main(page)).toContainText("元に戻せるのは、持ち主だけです");
  await page.getByRole("button", { name: "ごみ箱に入れる" }).click();
  await expect(page).toHaveURL("/prescriptions/shared/7");
  await expect(main(page)).toContainText("共有された記録はありません");
});
