import type { Page } from "@playwright/test";
import type { CodeRecord } from "../../src/contract/code.ts";
import { jahisBytes, qrImage } from "../../scripts/preview/qr-image.ts";
import { codeMedication, codeRecord, expect, setDummy, test } from "./dummy.ts";

type Suggestion = CodeRecord["medications"][number]["suggestedDosage"];

/** 毎食後の候補。 */
const everyMeal = (amount: string | null): Suggestion => ({
  kind: "scheduled",
  mealRelation: "after_meal",
  doses: (["morning", "noon", "evening"] as const).map((slot) => ({ slot, timing: null, amount })),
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

test("用法の候補は、押したときだけ使う", async ({ page, request }) => {
  await setDummy(request, {
    code_records: [codeRecord({ medications: [codeMedication({ suggestedDosage: everyMeal("1") })] })],
  });
  await openMedications(page);
  const suggestion = page.getByRole("region", { name: "用法の候補" });
  await expect(suggestion).toContainText("朝食後 1 錠");
  // 押すまでは、文だけの用法のままにする。
  await expect(page.getByRole("button", { name: "用法 【分３ 毎食後服用】", exact: true })).toBeVisible();
  await expect(page.getByLabel("1 日量")).toHaveValue("3");

  await suggestion.getByRole("button", { name: "この用法を使う" }).click();
  await expect(suggestion).toHaveCount(0);
  // 元の文は補足に残る。
  await expect(page.getByRole("button", { name: /^用法 .*夕食後 1 錠.*【分３ 毎食後服用】$/ })).toBeVisible();
  await expect(page.getByText("1 日量 3 錠、総量 21 錠")).toBeVisible();
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/prescriptions\/1$/);
  await expect(page.getByText("朝食後 1 錠")).toBeVisible();
  // 登録済みの薬には、候補を出さない。
  await page.goto("/prescriptions/1/edit");
  await page.getByRole("button", { name: "薬", exact: true }).click();
  await expect(page.getByLabel("薬の名前")).toBeVisible();
  await expect(suggestion).toHaveCount(0);
});

test("候補を使わずに登録できる", async ({ page, request }) => {
  await setDummy(request, {
    code_records: [codeRecord({ medications: [codeMedication({ suggestedDosage: everyMeal("1") })] })],
  });
  await openMedications(page);
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/prescriptions\/1$/);
  await expect(page.getByText("【分３ 毎食後服用】")).toBeVisible();
  await expect(page.getByText("朝食後 1 錠")).toHaveCount(0);
});

test("候補のある薬を一覧で示し、量がなければ入れてもらう", async ({ page, request }) => {
  const asNeeded: Suggestion = {
    ...{ kind: "as_needed", situations: ["pain"], otherSituation: null },
    ...{ amount: "1", dailyLimit: 3, intervalHours: null },
  };
  await setDummy(request, {
    code_records: [
      codeRecord({
        // 昔の記録では、残量を数えない。
        dispensedOn: new Date().toISOString().slice(0, 10),
        medications: [
          codeMedication({ name: "割り切れない薬", doseAmount: "4", suggestedDosage: everyMeal(null) }),
          codeMedication({ name: "頓服の薬", dosageForm: "as_needed", doseAmount: "1", suggestedDosage: asNeeded }),
          codeMedication({ name: "候補のない薬", usage: "隔日 朝食後" }),
        ],
      }),
    ],
  });
  await openMedications(page);
  const suggestion = page.getByRole("region", { name: "用法の候補" });
  const open = (name: string) => page.getByRole("button", { name: `${name} を修正` });
  await expect(open("割り切れない薬")).toHaveAccessibleDescription("用法の候補あり");
  await expect(open("候補のない薬")).toHaveAccessibleDescription("");

  await open("候補のない薬").click();
  await expect(page.getByLabel("薬の名前")).toHaveValue("候補のない薬");
  await expect(suggestion).toHaveCount(0);

  await open("割り切れない薬").click();
  await expect(suggestion).toContainText("1 回の量は決められませんでした");
  await suggestion.getByRole("button", { name: "この用法を使う" }).click();
  await expect(page.getByText("総量が分からないので、まだ数えられません")).toBeVisible();

  await open("頓服の薬").click();
  await expect(suggestion).toContainText("痛いとき 1 錠");
  await expect(suggestion).toContainText("1 日 3 回まで");
  // 使った薬には、もう示さない。
  await expect(open("割り切れない薬")).toHaveAccessibleDescription("");
  // 用量を直したら、元の用量から作った候補を勧めない。
  await page.getByLabel("1 回量").fill("2");
  await expect(suggestion).toHaveCount(0);
});
