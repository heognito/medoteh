import type { Page } from "@playwright/test";
import type { Dosage } from "../../src/contract/dosage.ts";
import { jahisBytes, qrImage } from "../../scripts/preview/qr-image.ts";
import { ACTIVE_AI, askedMedications, codeMedication, codeRecord, expect, setDummy, test } from "./dummy.ts";

/** 食後に飲む用法。 */
const after = (...slots: ("morning" | "noon" | "evening")[]): Extract<Dosage, { kind: "scheduled" }> => ({
  kind: "scheduled",
  mealRelation: "after_meal",
  doses: slots.map((slot) => ({ slot, timing: null, amount: "1" })),
  dayRule: "daily",
  weekdays: [],
});

/** QR を読み、確認画面の薬の手順まで進む。中身はダミーが決めるので、画像は何でもよい。 */
async function openMedications(page: Page) {
  const buffer = qrImage([jahisBytes(["JAHISTC08,1"])]);
  await page.goto("/prescriptions/import");
  await page.getByLabel("画像を選ぶ").setInputFiles({ name: "qr.png", mimeType: "image/png", buffer });
  await page.getByRole("button", { name: /確かめて登録する/ }).click();
  await page.getByRole("button", { name: "薬へ進む" }).click();
}

/** 規則と AI の候補の枠。 */
const suggestions = (page: Page) => ({
  rule: page.getByRole("region", { name: "用法の候補", exact: true }),
  ai: page.getByRole("region", { name: "AI による用法の候補" }),
});

test("規則で読めない用法に、AI の候補が後から出て、押したときだけ使う", async ({ page, request }) => {
  const medications = [codeMedication({ usage: "分１ 朝食後 月・木曜日", doseAmount: "1" })];
  await setDummy(request, { ai: ACTIVE_AI, ai_answers: [null], code_records: [codeRecord({ medications })] });
  await openMedications(page);
  const { rule, ai } = suggestions(page);
  // 待つ間も、入力と、次の手順へ進むことができる。
  await expect(page.getByRole("status")).toHaveText("AI が用法を読んでいます。待たずに進められます。");
  await page.getByLabel("日数").fill("5");
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "戻る", exact: true }).last().click();

  await setDummy(request, {
    ai_answers: [{ dosage: { ...after("morning"), dayRule: "weekdays", weekdays: ["mon"] } }],
  });
  await expect(ai).toContainText("朝食後 1 錠");
  await expect(ai).toContainText("毎週 月");
  await expect(rule).toHaveCount(0);
  await expect(page.getByLabel("日数")).toHaveValue("5");
  await expect(page.getByRole("button", { name: "用法 分１ 朝食後 月・木曜日", exact: true })).toBeVisible();

  await ai.getByRole("button", { name: "この用法を使う" }).click();
  await expect(ai).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^用法 朝食後 1 錠.*月・木曜日$/ })).toBeVisible();
});

test("AI と規則の候補が違えば両方を並べ、同じなら 1 つだけ見せる", async ({ page, request }) => {
  const every = after("morning", "noon", "evening");
  const names = ["違う薬", "同じ薬", "読めない薬", "塗り薬", "捨てた薬", "失敗した薬"];
  const medications = names.map((name) =>
    codeMedication({ name, suggestedDosage: name === "違う薬" || name === "同じ薬" ? every : null }),
  );
  medications[3] = codeMedication({ name: "塗り薬", dosageForm: "external" });
  // 並びと数の書き方が違うだけなら、同じ用法とみなす。
  const same = { ...every, doses: every.doses.toReversed().map((dose) => ({ ...dose, amount: "1.0" })) };
  await setDummy(request, {
    ai: ACTIVE_AI,
    ai_answers: [
      { dosage: after("morning") },
      { dosage: same },
      {},
      null,
      { failure: "wrong_answer" },
      { failure: "timeout" },
    ],
    code_records: [codeRecord({ medications })],
  });
  await openMedications(page);
  const { rule, ai } = suggestions(page);
  const open = (name: string) => page.getByRole("button", { name: `${name} を修正` });
  const status = page.getByRole("status");
  await expect(open("読めない薬")).toHaveAccessibleDescription("");

  await open("違う薬").click();
  await expect(status).toContainText("2 つの候補が違います");
  await expect(rule).toContainText("夕食後 1 錠");
  await expect(ai).not.toContainText("夕食後");
  await open("同じ薬").click();
  await expect(status).toHaveText("AI の候補も、下の候補と同じです。");
  await expect(rule).toBeVisible();
  await expect(ai).toHaveCount(0);
  await open("読めない薬").click();
  await expect(status).toHaveText("AI からは、候補が出ませんでした。");
  await open("塗り薬").click();
  await expect(status).toHaveCount(0);
  await open("捨てた薬").click();
  await expect(status).toContainText("使えないので捨てました");
  await open("失敗した薬").click();
  await expect(status).toContainText("時間内に応答がありませんでした");
  // Ollama には 1 つずつ、並びの順に尋ねる。塗り薬は尋ねない。
  expect(await askedMedications(request)).toEqual([0, 1, 2, 4, 5]);
});

test("用量を直したら、後から届いた AI の候補も勧めない", async ({ page, request }) => {
  await setDummy(request, { ai: ACTIVE_AI, ai_answers: [null], code_records: [codeRecord()] });
  await openMedications(page);
  await expect(page.getByRole("status")).toBeVisible();
  await page.getByLabel("1 日量").fill("6");
  const answered = page.waitForResponse("**/api/v1/ai-suggestions");
  await setDummy(request, { ai_answers: [{ dosage: after("morning") }] });
  await answered;
  await expect(suggestions(page).ai).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
});

test("使えない設定では AI に尋ねず、画面を離れたら打ち切る", async ({ page, request }) => {
  const records = { code_records: [codeRecord()], ai_answers: [null] };
  for (const ai of [
    { ...ACTIVE_AI, enabled: false },
    { ...ACTIVE_AI, check: null },
    { ...ACTIVE_AI, check: { ...ACTIVE_AI.check, failure: "timeout" as const } },
  ]) {
    await setDummy(request, { ai, ...records });
    const read = page.waitForResponse("**/api/v1/account/ai");
    await openMedications(page);
    await read;
    await expect(page.getByLabel("薬の名前")).toBeVisible();
    await expect(page.getByRole("status")).toHaveCount(0);
  }
  expect(await askedMedications(request)).toEqual([]);

  await setDummy(request, { ai: ACTIVE_AI });
  await openMedications(page);
  await expect(page.getByRole("status")).toBeVisible();
  const stopped = page.waitForEvent("requestfailed", (sent) => sent.url().endsWith("/ai-suggestions"));
  await page.getByRole("navigation").getByRole("link").first().click();
  await stopped;
});

test("ブラウザが送る設定では、要求をそのまま送り、応答を渡す", async ({ page, request }) => {
  await setDummy(request, {
    ai: { ...ACTIVE_AI, access: "browser" },
    ai_answers: [{ dosage: after("morning") }],
    code_records: [codeRecord()],
  });
  const answered = page.waitForRequest((sent) => sent.postDataJSON()?.relayed?.version === "1");
  await openMedications(page);
  const { relayed, medication } = (await answered).postDataJSON();
  expect({ relayed, medication }).toEqual({
    relayed: { version: "1", reply: { status: 200, body: '{"status":"ok"}' } },
    medication: 0,
  });
  await expect(suggestions(page).ai).toContainText("朝食後 1 錠");
});
