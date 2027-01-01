import type { Page } from "@playwright/test";
import { jahisBytes, qrImage } from "../../scripts/preview/qr-image.ts";
import { codeMedication, codeRecord, expect, linkedImages, receivedCodes, setDummy, test } from "./dummy.ts";

/** 実際の QR と同じくらい長い中身。Shift_JIS でないと文字が壊れる。 */
const LINES = [
  "JAHISTC08,1",
  "1,見本 太郎,1,19800101,,,,,,,",
  "5,20260401,1",
  "11,見本薬局 駅前店,13,4,1234567,,,,1",
  ...Array.from({ length: 12 }, (_, index) => `201,${index},ﾐﾎﾝ錠５ｍｇ「見本」,3,錠,2,620004992,1,,,`),
  "301,1,【分３ 毎食後服用】,7,日分,1,1,,1",
];

/** 画面に渡すファイル。 */
const file = (buffer: Buffer, mimeType = "image/png") => ({ name: "qr.png", mimeType, buffer });

/** お薬手帳の QR が写った画像。 */
const image = () => file(qrImage([jahisBytes(LINES)]));

/** 画像を選び、読み終わるのを待つ。 */
async function readCodes(page: Page) {
  await page.goto("/prescriptions/import");
  await page.getByLabel("画像を選ぶ").setInputFiles(image());
  await expect(page.getByRole("heading", { name: /件の記録が見つかりました/ })).toBeVisible();
}

test("QR の画像を読み、確かめて直してから登録する", async ({ page, request }) => {
  const external: string[] = [];
  page.on("request", (sent) => {
    if (!sent.url().startsWith("http://localhost:") && !sent.url().startsWith("data:")) external.push(sent.url());
  });
  const remarks = [
    { kind: "doctor" as const, medications: [], text: "見本 次郎（内科）" },
    { kind: "caution" as const, medications: ["見本錠 5mg"], text: "眠くなることがあります。" },
  ];
  await setDummy(request, { code_records: [codeRecord({ remarks })] });
  await page.goto("/prescriptions/new");
  await page.getByRole("link", { name: "QR から登録" }).click();
  await page.getByLabel("画像を選ぶ").setInputFiles(image());

  const card = page.getByRole("listitem").filter({ hasText: "2026年4月1日" });
  await expect(card.getByText("見本錠 5mg")).toBeVisible();
  await expect(card.getByText("1 日量 3 錠・7 日分")).toBeVisible();
  await expect(card.getByText("【分３ 毎食後服用】")).toBeVisible();
  // 文字コードを変えずに、QR の中身だけを送る。画像は送らず、外部のサーバーも使わない。
  expect(await receivedCodes(request)).toEqual([Buffer.from(jahisBytes(LINES)).toString("base64")]);
  expect(external).toEqual([]);

  await card.getByRole("button", { name: /確かめて登録する/ }).click();
  await expect(page.getByRole("heading", { name: "内容の確認" })).toBeVisible();
  await expect(page.getByLabel("調剤日")).toHaveValue("2026-04-01");
  await expect(page.getByLabel("医療機関")).toHaveValue("見本病院");
  await page.getByLabel("病気・症状 1").fill("花粉症");
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await expect(page.getByLabel("薬の名前")).toHaveValue("見本錠 5mg");
  await expect(page.getByLabel("1 日量")).toHaveValue("3");
  await expect(page.getByRole("button", { name: /^用法 【分３ 毎食後服用】/ })).toBeVisible();
  await page.getByLabel("日数").fill("5");
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await expect(page.getByLabel("メモ")).toHaveValue(
    "医師: 見本 次郎（内科）\n注意（見本錠 5mg）: 眠くなることがあります。",
  );
  await page.getByLabel("薬局での支払額（円）").fill("800");
  await page.getByRole("button", { name: "保存する" }).click();

  await expect(page).toHaveURL(/\/prescriptions\/1$/);
  await expect(page.getByText("5 日分")).toBeVisible();
  await expect(page.getByText("花粉症")).toBeVisible();
});

test("複数の記録を、1 件ずつ登録する", async ({ page, request }) => {
  const otc = codeMedication({
    kind: "otc",
    name: "見本かぜ薬",
    doseAmount: null,
    unit: null,
    usage: "",
    days: null,
    takenFrom: "2026-03-01",
    takenUntil: "2026-03-03",
  });
  await setDummy(request, {
    code_records: [
      codeRecord({ warnings: ["missing_unit"], medications: [codeMedication({ unit: null })] }),
      codeRecord({ kind: "self_purchase", dispensedOn: null, hospital: null, pharmacy: null, medications: [otc] }),
      codeRecord({ dispensedOn: "2026-02-01", medications: [], remarks: [] }),
    ],
  });
  await readCodes(page);
  await expect(page.getByRole("heading", { name: "3 件の記録が見つかりました" })).toBeVisible();
  await expect(page.getByText("単位が書かれていない薬を、「個」としました")).toBeVisible();
  // 薬のないデータは登録できない。
  await expect(page.getByText("薬が含まれていないので、登録できません")).toBeVisible();

  await page.getByRole("button", { name: /自己購入を確かめて登録する/ }).click();
  await expect(page.getByRole("radio", { name: "自己購入" })).toBeChecked();
  // 確かめるのをやめても、読み取った内容は残る。
  await page.getByRole("button", { name: "戻る" }).click();
  await page.getByRole("button", { name: /自己購入を確かめて登録する/ }).click();
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await expect(
    page.getByRole("button", { name: /服用した期間: 2026年3月1日\(日\) 〜 2026年3月3日\(火\)/ }),
  ).toBeVisible();
  await expect(page.getByLabel("購入済")).toBeChecked();
  // 服用を終えた薬なので、残量は数えない。
  await expect(page.getByLabel("残量を数える")).not.toBeChecked();
  await page.getByRole("button", { name: "メモへ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();

  // 残りがあれば、一覧に戻る。
  const saved = page.getByRole("listitem").filter({ hasText: "見本かぜ薬" }).first();
  await expect(saved.getByText("登録済みです")).toBeVisible();
  await expect(page.getByRole("button", { name: /確かめて登録する/ })).toHaveCount(1);
  await page.getByRole("button", { name: /受診を確かめて登録する/ }).click();
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await expect(page.getByRole("button", { name: "単位 個" })).toBeVisible();
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/prescriptions\/2$/);
});

test("登録済みの記録は、開くか、ごみ箱から戻す", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()] });
  await readCodes(page);
  await page.getByRole("button", { name: /確かめて登録する/ }).click();
  for (const step of ["薬", "支払額"]) await page.getByRole("button", { name: `${step}へ進む` }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/prescriptions\/1$/);

  await readCodes(page);
  await expect(page.getByRole("button", { name: /確かめて登録する/ })).toHaveCount(0);
  await page.getByRole("link", { name: "登録した記録を開く" }).click();
  await page.getByRole("button", { name: "ごみ箱に入れる" }).click();
  await expect(page).toHaveURL(/\/prescriptions$/);

  await setDummy(request, { code_records: [codeRecord({ registered: { id: 1, trashed: true } })] });
  await readCodes(page);
  await expect(page.getByText("同じ内容の記録が、ごみ箱にあります")).toBeVisible();
  await page.getByRole("button", { name: "ごみ箱から元に戻す" }).click();
  await expect(page).toHaveURL(/\/prescriptions\/1$/);
  await expect(page.getByRole("heading", { name: "見本錠 5mg" })).toBeVisible();
});

test("読めない画像では、理由を伝えて選び直せる", async ({ page, request }) => {
  await page.goto("/prescriptions/import");
  const select = page.getByLabel("画像を選ぶ");
  const alert = page.getByRole("main").getByRole("alert");
  await select.setInputFiles(file(Buffer.from("画像ではない")));
  await expect(alert).toHaveText(/画像を開けませんでした/);
  // QR のない画像。
  const blank = Buffer.from(await page.screenshot());
  await select.setInputFiles(file(blank));
  await expect(alert).toHaveText(/お薬手帳の QR が見つかりませんでした/);
  // お薬手帳ではない QR は、サーバーが断る。1 枚に写ったすべての QR を送る。
  await select.setInputFiles(file(qrImage(["https://example.com/", "text"])));
  await expect(alert).toHaveText(/お薬手帳の QR が見つかりませんでした/);
  const texts = (await receivedCodes(request)).map((code) => Buffer.from(code, "base64").toString());
  expect(texts.sort()).toEqual(["https://example.com/", "text"]);

  await setDummy(request, { code_records: [codeRecord()] });
  await select.setInputFiles(image());
  await expect(page.getByRole("heading", { name: "1 件の記録が見つかりました" })).toBeVisible();
  await expect(alert).toHaveCount(0);
});

/** 規格の機能で分かれた QR の、`number` 番目の中身。 */
const part = (number: number, id = "1") =>
  jahisBytes([LINES[0]!, ...LINES.slice(number * 5 - 4, number * 5 + 1), `911,${id},3,${number}`]);

test("分かれた QR を、順番に関係なくまとめる", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()] });
  await page.goto("/prescriptions/import");
  const select = page.getByLabel("画像を選ぶ");
  const alert = page.getByRole("main").getByRole("alert");
  const found = page.getByRole("heading", { name: "1 件の記録が見つかりました" });

  await select.setInputFiles(file(qrImage([part(3)])));
  await expect(page.getByText("3 枚中 1 枚を読みました")).toBeVisible();
  await expect(page.getByText("残り: 1、2 枚目")).toBeVisible();
  await expect(found).toHaveCount(0);
  // もう読んだもの、別の組、お薬手帳ではないものでは、読み終えた分を失わない。
  for (const [content, message] of [
    [part(3), /もう読んだ QR です/],
    [part(1, "2"), /別の QR が混ざっています/],
    [jahisBytes(LINES), /別の QR が混ざっています/],
    ["https://example.com/", /お薬手帳の QR が見つかりませんでした/],
  ] as const) {
    await select.setInputFiles(file(qrImage([content])));
    await expect(alert).toHaveText(message);
    await expect(page.getByText("3 枚中 1 枚を読みました")).toBeVisible();
  }
  await select.setInputFiles(file(qrImage([part(1)])));
  await expect(page.getByText("残り: 2 枚目")).toBeVisible();
  await expect(alert).toHaveCount(0);
  await select.setInputFiles(file(qrImage([part(2)])));
  await expect(found).toBeVisible();
  await expect(page.getByText(/枚を読みました/)).toHaveCount(0);
  // 断られた QR は、送る中身に混ぜない。
  expect(await receivedCodes(request)).toEqual([3, 1, 2].map((number) => Buffer.from(part(number)).toString("base64")));

  // 1 枚に全部写っていれば、1 度で読む。
  await select.setInputFiles(file(qrImage([part(2), part(1), part(3)], 4)));
  await expect(found).toBeVisible();
  expect(await receivedCodes(request)).toHaveLength(3);
});

test("分かれた QR を、最初からやり直す", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()] });
  await page.goto("/prescriptions/import");
  const select = page.getByLabel("画像を選ぶ");
  await select.setInputFiles(file(qrImage([part(1)])));
  await expect(page.getByRole("link", { name: "手で入力する" })).toBeVisible();
  await page.getByRole("button", { name: "最初からやり直す" }).click();
  await expect(page.getByText(/枚を読みました/)).toHaveCount(0);
  await select.setInputFiles(file(qrImage([part(2, "2")])));
  await expect(page.getByText("残り: 1、3 枚目")).toBeVisible();
});

test("コード連結で分かれた QR を、つないでから送る", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()] });
  const images = await linkedImages(request, jahisBytes(LINES), 3);
  const [other] = await linkedImages(request, jahisBytes([...LINES, "501,別の備考,1"]), 3);
  await page.goto("/prescriptions/import");
  const select = page.getByLabel("画像を選ぶ");
  const found = page.getByRole("heading", { name: "1 件の記録が見つかりました" });
  await select.setInputFiles(file(images[1]!));
  await expect(page.getByText("残り: 1、3 枚目")).toBeVisible();
  await select.setInputFiles(file(other!));
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(/別の QR が混ざっています/);
  await select.setInputFiles(file(images[2]!));
  await expect(page.getByText("残り: 1 枚目")).toBeVisible();
  expect(await receivedCodes(request)).toEqual([]);
  await select.setInputFiles(file(images[0]!));
  await expect(found).toBeVisible();
  expect(await receivedCodes(request)).toEqual([Buffer.from(jahisBytes(LINES)).toString("base64")]);

  // 規格の分割と QR の連結が、同時に使われているもの（仕様書 3.2.9 の（３））。
  for (const number of [1, 2]) await select.setInputFiles(file(qrImage([part(number)])));
  const last = await linkedImages(request, part(3), 2);
  await select.setInputFiles(file(last[1]!));
  await expect(page.getByText("3 枚中 2 枚を読みました")).toBeVisible();
  await expect(page.getByText("2 枚中 1 枚を読みました")).toBeVisible();
  await select.setInputFiles(file(last[0]!));
  await expect(found).toBeVisible();
});

test("手帳の持ち主を覚え、違う人の QR を知らせる", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord({ patient: { name: "見本 太郎", isHolder: null } })] });
  await readCodes(page);
  const question = page.getByRole("region", { name: "手帳の持ち主" });
  await expect(question).toContainText("「見本 太郎」さんの QR です");
  await question.getByRole("button", { name: "覚えない" }).click();
  await expect(question).toHaveCount(0);

  await readCodes(page);
  // 氏名を比べるのはサーバーの仕事なので、覚えた後の応答をここで決める。
  await setDummy(request, { code_records: [codeRecord()] });
  await question.getByRole("button", { name: "覚える", exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByText("この手帳の持ち主「")).toHaveCount(0);

  await setDummy(request, { code_records: [codeRecord({ patient: { name: "見本 花子", isHolder: false } })] });
  await readCodes(page);
  await expect(
    page.getByText("「見本 花子」さんの QR です。この手帳の持ち主「見本 太郎」さんと違います。"),
  ).toBeVisible();
  // 止めはしない。
  await expect(page.getByRole("button", { name: /確かめて登録する/ })).toBeEnabled();

  await page.goto("/account/medicines");
  const name = page.getByLabel("持ち主の氏名");
  await expect(name).toHaveValue("見本 太郎");
  await name.fill("");
  await page.getByRole("button", { name: "氏名を保存する" }).click();
  await expect(page.getByText("保存しました")).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue("");
});
