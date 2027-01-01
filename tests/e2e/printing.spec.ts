import type { APIRequestContext, Page } from "@playwright/test";
import { THEMES } from "../../src/domain/display.ts";
import { codeOriginal, codeRecord, expect, importRecord, receiveHandbook, setDummy, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 薬 1 つ分の入力。 */
const medicine = (name: string, changes: Record<string, unknown> = {}) => ({
  id: null,
  kind: "prescription",
  name,
  dosageForm: "internal",
  doseAmount: null,
  unit: { code: "tablet", name: null },
  dosage: {
    kind: "scheduled",
    mealRelation: "after_meal",
    doses: ["morning", "evening"].map((slot) => ({ slot, timing: null, amount: "1" })),
    dayRule: "daily",
    weekdays: [],
  },
  usage: "",
  days: 7,
  totalOverride: null,
  acquired: false,
  shop: null,
  purchasedOn: null,
  paidYen: null,
  tracking: null,
  ...changes,
});

/** 記録を 1 件登録する。 */
async function register(request: APIRequestContext, changes: Record<string, unknown> = {}) {
  const empty = { conditions: [], hospitalPaidYen: null, pharmacyPaidYen: null, note: "" };
  const places = { hospital: "あさひ医院", pharmacy: "ひかり薬局" };
  const days = { visitedOn: "2026-03-01", dispensedOn: null };
  const data = { kind: "visit", ...days, ...places, ...empty, medications: [medicine("朝夕の薬")], ...changes };
  expect((await request.post(`${API}/prescriptions`, { data })).ok()).toBe(true);
}

/** できあがりの見本。高さを測るための写しは、読み上げにも出ないので含めない。 */
const preview = (page: Page) => page.getByRole("region", { name: "できあがりの見本" });
const sheets = (page: Page) => preview(page).getByRole("list").first().locator("> li");
const slips = (page: Page) => preview(page).getByRole("article");

/** 記録の画面から開き、すべての記録を選んで、設定の画面へ進む。 */
async function chooseAll(page: Page) {
  await page.goto("/prescriptions");
  await page.getByRole("link", { name: "印刷" }).click();
  await page.getByRole("button", { name: "表示中をすべて選ぶ" }).click();
  await page.getByRole("button", { name: "印刷の設定へ進む" }).click();
  await expect(page.getByRole("button", { name: "印刷する" })).toBeEnabled();
}

/** PDF にして、ページの数と、大きさ（mm）を返す。 */
async function toPdf(page: Page) {
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: false })).toString("latin1");
  const boxes = [...pdf.matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)];
  const toMillimeters = (points: string | undefined) => Math.round((Number(points) / 72) * 25.4);
  return { pages: boxes.length, size: [toMillimeters(boxes[0]?.[1]), toMillimeters(boxes[0]?.[2])] };
}

test("絞り込みを組み合わせて記録を選び、絞り込みを変えても選んだものを残す", async ({ page, request }) => {
  await register(request, { conditions: ["高血圧"], medications: [medicine("血圧の薬")] });
  await register(request, {
    visitedOn: "2026-03-20",
    hospital: "ゆうひ医院",
    conditions: ["かぜ"],
    medications: [
      medicine("熱の薬", {
        dosageForm: "as_needed",
        dosage: {
          ...{ kind: "as_needed", situations: ["fever"], otherSituation: null },
          ...{ amount: "1", dailyLimit: null, intervalHours: null },
        },
      }),
    ],
  });
  await register(request, { visitedOn: "2026-03-25", conditions: ["かぜ"], medications: [medicine("せきの薬")] });
  await page.goto("/prescriptions");
  await page.getByRole("link", { name: "印刷" }).click();
  const record = (name: string) => page.getByRole("checkbox", { name });
  const next = page.getByRole("button", { name: "印刷の設定へ進む" });
  await expect(record("薬")).toHaveCount(3);
  await expect(next).toBeDisabled();

  await page.getByLabel("病気・症状").selectOption("かぜ");
  await expect(record("薬")).toHaveCount(2);
  await page.getByLabel("飲む時間帯").selectOption("朝");
  await expect(record("薬")).toHaveCount(1);
  await expect(record("せきの薬")).toBeVisible();
  await page.getByLabel("飲む時間帯").selectOption("頓服");
  await expect(record("熱の薬")).toBeVisible();
  await page.getByLabel("医療機関").selectOption("あさひ医院");
  await expect(page.getByText("当てはまる記録がありません")).toBeVisible();

  await page.getByRole("button", { name: "絞り込みをやめる" }).click();
  await page.getByLabel("この日まで").fill("2026-03-20");
  await expect(record("薬")).toHaveCount(2);
  await page.getByRole("button", { name: "表示中をすべて選ぶ" }).click();
  await record("血圧の薬").uncheck();
  await page.getByLabel("この日まで").fill("");
  await page.getByLabel("この日から").fill("2026-03-25");
  await record("せきの薬").check();
  await expect(page.getByText("2 件を選択中（うち 1 件は表示していません）")).toBeVisible();
  await next.click();
  // 手帳は古い順に貼る。
  await expect(slips(page)).toHaveCount(2);
  await expect(slips(page).filter({ hasText: "熱の薬" })).toContainText("熱が出たとき");
  await expect(slips(page).filter({ hasText: "せきの薬" })).toContainText("朝食後 1 錠、夕食後 1 錠");
  await page.getByRole("button", { name: "前の画面に戻る" }).click();
  await expect(page.getByText("2 件を選択中")).toBeVisible();
});

test("QR から登録した記録は原文を、ほかは記録の内容をシールにする", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()], original: codeOriginal, holder: { name: "見本 花子" } });
  await importRecord(request);
  await register(request, { conditions: ["高血圧"], note: "自分で書いたメモ" });
  await chooseAll(page);
  const scanned = slips(page).filter({ hasText: "原文の薬 5mg" });
  await expect(scanned).toContainText("2026年4月1日");
  await expect(scanned).toContainText("見本 太郎様");
  await expect(scanned).toContainText("1 日量 3錠");
  await expect(scanned).toContainText("7日分");
  // 知らない行も落とさず、ただの文字として出す。
  await expect(scanned).toContainText("999,<b>新しい行</b>");
  await expect(scanned).toContainText("QR の原文から作成");
  const written = slips(page).filter({ hasText: "朝夕の薬" });
  for (const text of ["見本 花子様", "あさひ医院", "ひかり薬局", "高血圧", "自分で書いたメモ", "手帳の記録から作成"]) {
    await expect(written).toContainText(text);
  }
  // 表紙には、お名前と発行日を書く。
  await expect(sheets(page).first()).toContainText("お薬手帳");
  await expect(sheets(page).first()).toContainText("見本 花子");
  await expect(sheets(page).first()).toContainText("発行日2026年3月1日");
  // 空にすると、欄ごと消える。
  await page.getByRole("textbox", { name: "表紙のお名前" }).fill(" ");
  await expect(sheets(page).first()).not.toContainText("お名前");
  await expect(sheets(page).first()).toContainText("発行日");
});

test("黒塗りにした項目は、見出しだけを残し、元の文字をページに残さない", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()], original: codeOriginal, holder: { name: "見本 太郎" } });
  await importRecord(request);
  await chooseAll(page);
  const html = () => preview(page).evaluate((element) => element.outerHTML);
  const secrets = ["見本 太郎", "見本県", "乳製品", "見本病院", "見本 次郎", "見本薬局", "新しい行", "1980"];
  for (const secret of secrets) expect(await html()).toContain(secret);

  await page.getByText("住所", { exact: true }).first().click();
  await expect(slips(page).getByRole("img", { name: "黒塗り" })).toHaveCount(1);
  expect(await html()).not.toContain("見本県");
  expect(await html()).toContain("乳製品");

  await page.getByRole("button", { name: "すべて黒塗りにする" }).click();
  await expect(slips(page).getByRole("img", { name: "黒塗り" })).toHaveCount(8);
  for (const secret of secrets.slice(1)) expect(await html()).not.toContain(secret);
  // 表紙のお名前だけは、欄に入れたとおりに載せる。空にすれば、どこにも残らない。
  await expect(slips(page)).not.toContainText("見本 太郎");
  await expect(sheets(page).first()).toContainText("見本 太郎");
  await page.getByRole("textbox", { name: "表紙のお名前" }).fill("");
  await expect(sheets(page).first()).not.toContainText("お名前");
  expect(await html()).not.toContain("見本 太郎");
  // 項目があることと、薬は隠さない。
  for (const label of ["生年月日", "住所", "アレルギー歴", "医療機関", "原文の薬 5mg"]) {
    await expect(slips(page)).toContainText(label);
  }
  // 長さから文字の数が分からないように、帯の長さはどれも同じにする。
  const widths = await slips(page)
    .getByRole("img", { name: "黒塗り" })
    .evaluateAll((bars) => bars.map((bar) => Math.round(getComputedStyle(bar).width.replace("px", "") as never)));
  expect(new Set(widths).size).toBeLessThanOrEqual(2);
  await page.getByRole("button", { name: "すべて見せる" }).click();
  await expect(preview(page).getByRole("img", { name: "黒塗り" })).toHaveCount(0);
});

test("入りきらない記録は、何枚かのシールに分ける。どの用紙でも、はみ出さず、1 面が 1 ページになる", async ({
  page,
  request,
}) => {
  const long = "とても長いメモです。".repeat(100) + "\n最後の行";
  const medications = Array.from({ length: 24 }, (_, index) => medicine(`薬 ${index + 1} 番`));
  await register(request, { medications, note: long });
  await chooseAll(page);
  const counts: number[] = [];
  for (const [paper, width, height] of [
    ["B5", 257, 182],
    ["A5", 210, 148],
    ["B6", 182, 128],
    ["A6", 148, 105],
  ] as const) {
    await page.getByText(paper, { exact: true }).click();
    await expect(preview(page)).toHaveAttribute("data-paper", paper.toLowerCase());
    await expect(page.getByRole("button", { name: "印刷する" })).toBeEnabled();
    const count = await slips(page).count();
    counts.push(count);
    await expect(slips(page).first()).toContainText(`1 / ${count}`);
    await expect(slips(page).last()).toBeAttached();
    // 薬もメモも、分けたどれかに必ず入る。
    const text = (await slips(page).allTextContents()).join("");
    for (const { name } of medications) expect(text).toContain(name);
    expect(text.match(/とても長いメモです。/g)!.length).toBeGreaterThan(80);
    expect(text).toContain("最後の行");
    const overflowing = await slips(page).evaluateAll(
      (all) =>
        all.filter((slip) => slip.scrollHeight > slip.clientHeight + 1 || slip.scrollWidth > slip.clientWidth + 1)
          .length,
    );
    expect(overflowing).toBe(0);
    if (test.info().project.name === "phone") continue;
    expect(await toPdf(page)).toEqual({ pages: await sheets(page).count(), size: [width, height] });
  }
  // 小さい紙ほど、文字を縮めずに枚数を増やす。
  expect(counts).toEqual(counts.toSorted((a, b) => a - b));
  expect(counts.at(-1)).toBeGreaterThan(counts[0]!);
});

test("薬手帳では、重ねて折ると順に並び、折り線が付く。ふつうにとじるときは、前から順に並ぶ", async ({
  page,
  request,
}) => {
  for (let day = 1; day <= 5; day += 1) {
    await register(request, { visitedOn: `2026-03-0${day}`, medications: [medicine(`${day} 日の薬`)] });
  }
  await chooseAll(page);
  await expect(page.getByText("用紙 2 枚")).toBeVisible();
  await expect(sheets(page)).toHaveCount(4);
  await expect(preview(page).locator("[data-fold]")).toHaveCount(4);
  // 1 枚目の表は、左が裏表紙、右が表表紙。裏に返すと、2 ページ目が左に来る。
  await expect(sheets(page).nth(0)).toContainText(/1 枚目の表medotehお薬手帳/);
  await expect(sheets(page).nth(1)).toContainText(/1 枚目の裏.*1 日の薬/);
  await expect(sheets(page).nth(2)).toContainText(/2 枚目の表.*5 日の薬.*2 日の薬/);
  await expect(sheets(page).nth(3)).toContainText(/2 枚目の裏.*3 日の薬.*4 日の薬/);

  await page.getByText("ふつうにとじる").click();
  await expect(page.getByText("4 ページ", { exact: true })).toBeVisible();
  await expect(preview(page).locator("[data-fold]")).toHaveCount(0);
  await expect(sheets(page).nth(0)).toContainText("お薬手帳");
  await expect(sheets(page).nth(1)).toContainText(/1 日の薬.*2 日の薬/);
  await expect(sheets(page).nth(3)).toContainText("5 日の薬");
});

test("印刷するときは、紙だけを出す。ほかの画面の印刷は変えない", async ({ page, request }) => {
  await register(request);
  await chooseAll(page);
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute("data-printed", "");
  });
  await page.getByRole("button", { name: "印刷する" }).click();
  await expect(page.locator("body[data-printed]")).toBeAttached();
  await expect(page).toHaveTitle("お薬手帳");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("navigation", { name: "メニュー" })).toBeHidden();
  await expect(page.getByRole("button", { name: "印刷する" })).toBeHidden();
  await expect(slips(page)).toBeVisible();
  // 印刷に切り替わっても、割り付けは変わらない。大きさが変わった知らせが届くまで待つ。
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 100))));
  await expect(slips(page)).toHaveCount(1);
  await page.emulateMedia({ media: "screen" });
  await page.goto("/prescriptions");
  await expect(page.getByRole("link", { name: /朝夕の薬/ })).toBeVisible();
});

test("共有を受けた手帳では、見える項目だけから作り、原文を求めない", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()], original: codeOriginal, holder: { name: "自分 太郎" } });
  await importRecord(request);
  await register(request, { conditions: ["秘密の病気"], note: "秘密のメモ" });
  await receiveHandbook(request, [], { name: "母" });
  const asked: string[] = [];
  page.on("request", (one) => {
    if (one.url().includes("/original")) asked.push(one.url());
  });
  await page.goto("/prescriptions/shared/7");
  await page.getByRole("link", { name: "印刷" }).click();
  await expect(page.getByRole("heading", { name: "母 の手帳を印刷" })).toBeVisible();
  await expect(page.getByLabel("病気・症状")).toHaveCount(0);
  await page.getByRole("button", { name: "表示中をすべて選ぶ" }).click();
  await page.getByRole("button", { name: "印刷の設定へ進む" }).click();
  await expect(slips(page)).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "表紙のお名前" })).toHaveValue("母");
  await expect(preview(page)).not.toContainText("秘密");
  await expect(preview(page)).not.toContainText("自分 太郎");
  await expect(preview(page)).not.toContainText("QR の原文");
  expect(asked).toEqual([]);
});

test("原文を読めなければ、記録の内容で代えずに知らせる", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()], original: codeOriginal });
  await importRecord(request);
  await page.route("**/original", (route) => route.abort());
  await page.goto("/prescriptions/print");
  await page.getByRole("button", { name: "表示中をすべて選ぶ" }).click();
  await page.getByRole("button", { name: "印刷の設定へ進む" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "印刷する" })).toHaveCount(0);
  await page.unroute("**/original");
  await page.getByRole("button", { name: "もう一度試す" }).click();
  await expect(slips(page)).toContainText("原文の薬 5mg");
});

test("表紙はテーマごとに変わり、端末が暗くても紙は明るい色になる", async ({ page, request }) => {
  await register(request);
  await page.emulateMedia({ colorScheme: "dark" });
  const arts = new Set<string>();
  const icons = new Set<string>();
  const fonts = new Set<string>();
  for (const theme of THEMES) {
    await setDummy(request, { display: { theme, appearance: "dark", accountLayout: "grouped" } });
    await chooseAll(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const cover = sheets(page).first().locator(".half").last().locator("> div");
    arts.add(await cover.locator(".cover-art").innerHTML());
    // アイコンも、端末ではなく紙に合わせて、明るいほうの色にする。
    icons.add(await cover.locator("svg rect").evaluate((ground) => getComputedStyle(ground).fill));
    // 表紙の書体は、自分のサーバーから届き、題名に使われる。
    const font = await cover.evaluate((element) =>
      getComputedStyle(element).fontFamily.split(",")[0]!.replaceAll('"', ""),
    );
    fonts.add(font);
    await expect
      .poll(() =>
        page.evaluate(
          (name) =>
            [...document.fonts].filter((f) => f.family.replaceAll('"', "") === name && f.status === "loaded").length,
          font,
        ),
      )
      .toBeGreaterThan(0);
    const luminance = await cover.evaluate((element) => {
      const [r = 0, g = 0, b = 0] = getComputedStyle(element)
        .backgroundColor.match(/[\d.]+/g)!
        .map(Number);
      return (r + g + b) / 3;
    });
    expect(luminance).toBeGreaterThan(150);
  }
  expect(arts.size).toBe(THEMES.length);
  expect([...icons]).toEqual(["rgb(255, 209, 92)", "rgb(15, 18, 24)", "rgb(251, 199, 102)", "rgb(255, 255, 255)"]);
  expect([...fonts]).toEqual(["Yusei Magic", "Zen Kurenaido", "Yomogi", "Hachi Maru Pop"]);
});
