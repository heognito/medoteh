import type { APIRequestContext, Page } from "@playwright/test";
import { expect, slowReload, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";

/** 薬が 1 つの受診の記録を、ダミーに直接登録する。 */
async function register(request: APIRequestContext, medication: Record<string, unknown>) {
  const empty = { hospital: null, pharmacy: null, conditions: [], hospitalPaidYen: null, pharmacyPaidYen: null };
  const base = {
    id: null,
    kind: "prescription",
    name: "テスト薬",
    dosageForm: "internal",
    doseAmount: null,
    unit: { code: "tablet", name: null },
    dosage: null,
    usage: "",
    days: 7,
    totalOverride: null,
    acquired: true,
    shop: null,
    purchasedOn: null,
    paidYen: null,
    tracking: null,
  };
  const record = { kind: "visit", visitedOn: "2026-04-01", dispensedOn: null, note: "", ...empty };
  await request.post(`${API}/prescriptions`, { data: { ...record, medications: [{ ...base, ...medication }] } });
}

test("組み立てた用法を、時刻と量に分けて見せる", async ({ page, request }) => {
  const rest = await (
    await request.post(`${API}/timings`, { data: { name: "午後の休憩", icon: "mug", time: "15:00" } })
  ).json();
  const doses = [
    { slot: "morning", timing: null, amount: "1" },
    { slot: "bedtime", timing: null, amount: "0.5" },
    { slot: null, timing: { id: rest.id }, amount: null },
  ];
  const dosage = {
    kind: "scheduled",
    mealRelation: "after_meal",
    doses,
    dayRule: "weekdays",
    weekdays: ["thu", "mon"],
  };
  await register(request, { dosage, usage: "多めの水で" });
  await page.goto("/prescriptions/1");
  await expect(page.getByText("朝食後 1 錠")).toBeVisible();
  await expect(page.getByText("就寝前 0.5 錠")).toBeVisible();
  await expect(page.getByText("午後の休憩", { exact: true })).toBeVisible();
  await expect(page.getByText("毎週 月、木")).toBeVisible();
  await expect(page.getByText("多めの水で")).toBeVisible();
});

test("頓服の用法を、場面と上限で見せる", async ({ page, request }) => {
  const dosage = {
    kind: "as_needed",
    situations: ["pain", "fever"],
    otherSituation: null,
    amount: "1",
    dailyLimit: 3,
    intervalHours: 4,
  };
  await register(request, { dosageForm: "as_needed", dosage });
  await page.goto("/prescriptions/1");
  await expect(page.getByText("痛いときまたは熱が出たとき 1 錠")).toBeVisible();
  await expect(page.getByText("1 日 3 回まで、4 時間以上あける")).toBeVisible();
});

/** 新しい記録の、薬の入力まで進む。 */
async function openMedicine(page: Page) {
  await page.goto("/prescriptions/new");
  await page.getByLabel("調剤日").fill("2026-04-02");
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await page.getByLabel("薬の名前").fill("テスト薬");
  await page.getByLabel("日数").fill("14");
}

/** 入力を終えて保存し、記録の画面を待つ。 */
async function save(page: Page) {
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("link", { name: "修正する" })).toBeVisible();
}

test("時間帯を選んで用法を組み立てると、1 日量と総量が決まる", async ({ page }) => {
  await openMedicine(page);
  // 1 日量は計算で決まるので、入れさせない。
  await expect(page.getByLabel("1 日量")).toHaveCount(0);
  await page.getByRole("button", { name: "用法 決めていません" }).click();
  const dialog = page.getByRole("dialog");
  // 食事のない時間帯だけなら、食事との関係は聞かない。
  await dialog.getByRole("checkbox", { name: "就寝前" }).check();
  await expect(dialog.getByRole("group", { name: "食事との関係" })).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "朝", exact: true }).check();
  await dialog.getByRole("radio", { name: "食直前" }).check();
  await dialog.getByLabel("朝食直前 7:25").fill("0.5");
  await expect(dialog.getByLabel("就寝前 22:00")).toHaveValue("1");
  await dialog.getByRole("radio", { name: "曜日" }).check();
  // 曜日を 1 つも選ばないまま決めさせない。
  await dialog.getByRole("button", { name: "決める" }).click();
  await expect(dialog).toBeVisible();
  for (const day of ["木", "月"]) await dialog.getByRole("checkbox", { name: day }).check();
  await dialog.getByLabel("補足").fill("かまずに飲む");
  await dialog.getByRole("button", { name: "決める" }).click();

  await expect(page.getByText("1 日量 1.5 錠、総量 21 錠")).toBeVisible();
  await save(page);
  for (const text of ["朝食直前 0.5 錠", "就寝前 1 錠", "毎週 月、木", "かまずに飲む", "1.5 錠"]) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }

  // 修正では、前の内容から始まる。閉じるだけなら変わらない。
  await page.getByRole("link", { name: "修正する" }).click();
  await page.getByRole("list", { name: "登録の手順" }).getByRole("button", { name: "薬" }).click();
  const field = page.getByRole("button", { name: /^用法 朝食直前 0.5 錠/ });
  await field.click();
  await expect(dialog.getByRole("radio", { name: "食直前" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "木" })).toBeChecked();
  await dialog.getByRole("checkbox", { name: "就寝前" }).uncheck();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(field).toContainText("就寝前 1 錠");
});

test("用法を決める途中で、自分の時刻を足す", async ({ page }) => {
  await openMedicine(page);
  await page.getByRole("button", { name: /^用法/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "昼", exact: true }).check();
  await dialog.getByRole("button", { name: "時刻を追加" }).click();
  await dialog.getByLabel("時刻の名前").fill("午後の休憩");
  await dialog.getByLabel("時刻", { exact: true }).fill("15:00");
  await dialog.getByRole("button", { name: "保存する" }).click();
  // 足した時刻は選んだ状態になり、前に選んだものも残る。
  await expect(dialog.getByRole("checkbox", { name: "午後の休憩" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "昼", exact: true })).toBeChecked();
  await dialog.getByLabel("午後の休憩 15:00").fill("2");
  await dialog.getByRole("button", { name: "決める" }).click();
  await expect(page.getByText("1 日量 3 錠、総量 42 錠")).toBeVisible();
  await save(page);
  await expect(page.getByText("午後の休憩 2 錠")).toBeVisible();
});

test("頓服を選ぶと剤形が屯服になり、回数から総量を出す", async ({ page }) => {
  await openMedicine(page);
  await page.getByRole("button", { name: /^用法/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "頓服" }).check();
  await dialog.getByRole("checkbox", { name: "痛いとき" }).check();
  await dialog.getByLabel("ほかの場面").fill("発作のとき");
  await dialog.getByLabel("1 回の量（錠）").fill("2");
  await dialog.getByLabel("1 日の上限（回）").fill("3");
  await dialog.getByRole("button", { name: "決める" }).click();
  await expect(page.getByLabel("剤形")).toHaveValue("as_needed");
  await page.getByLabel("回数").fill("5");
  await expect(page.getByText("1 回量 2 錠、総量 10 錠")).toBeVisible();
  // 意味の合わない剤形に変えたら、用法を取り除く。
  await page.getByLabel("剤形").selectOption("内服");
  await expect(page.getByRole("button", { name: "用法 決めていません" })).toBeVisible();
});

test("前に文で入れた用法と 1 日量は、そのまま残り、組み立て直せる", async ({ page, request }) => {
  await register(request, { usage: "朝夕食後", doseAmount: "2" });
  await page.goto("/prescriptions/1/edit");
  await page.getByRole("list", { name: "登録の手順" }).getByRole("button", { name: "薬" }).click();
  await expect(page.getByLabel("1 日量")).toHaveValue("2");
  await page.getByRole("button", { name: "用法 朝夕食後" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("補足")).toHaveValue("朝夕食後");
  // 時間帯を選ばずに決めれば、文だけの用法のままになる。
  await dialog.getByRole("button", { name: "決める" }).click();
  await expect(page.getByLabel("1 日量")).toHaveValue("2");
  await page.getByRole("button", { name: "用法 朝夕食後" }).click();
  await dialog.getByRole("checkbox", { name: "夕", exact: true }).check();
  await dialog.getByLabel("補足").fill("");
  await dialog.getByRole("button", { name: "決める" }).click();
  await expect(page.getByLabel("1 日量")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "用法 夕食後 1 錠" })).toBeVisible();
});

test("外用では、全量と用法を別に入れる", async ({ page }) => {
  await openMedicine(page);
  await page.getByLabel("剤形").selectOption("外用");
  await page.getByLabel("全量").fill("50");
  await page.getByRole("button", { name: /^用法/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "朝", exact: true }).check();
  // 塗る量などは決まらないことが多いので、空のままにできる。
  await expect(dialog.getByLabel("朝食後 8:00")).toHaveValue("");
  await dialog.getByRole("radio", { name: "決めない" }).check();
  await dialog.getByRole("button", { name: "決める" }).click();
  await expect(page.getByRole("button", { name: "用法 朝", exact: true })).toBeVisible();
  await expect(page.getByLabel("全量")).toHaveValue("50");
});

test("よく使う用法を選び、自分の用法を保存して次の薬で使う", async ({ page }) => {
  await openMedicine(page);
  await page.getByRole("button", { name: /^用法/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "毎食後" }).click();
  await expect(dialog.getByRole("group", { name: "1 回の量（錠）" }).getByRole("textbox")).toHaveCount(3);
  await dialog.getByLabel("昼食後 12:30").fill("0.5");

  // 量に誤りがあれば、保存に進ませない。
  await dialog.getByLabel("朝食後 8:00").fill("たくさん");
  await dialog.getByRole("button", { name: "よく使う用法に保存" }).click();
  await expect(dialog.getByLabel("用法の名前")).toHaveCount(0);
  await dialog.getByLabel("朝食後 8:00").fill("2");
  await dialog.getByRole("button", { name: "よく使う用法に保存" }).click();
  await dialog.getByLabel("用法の名前").fill("昼は半分");
  await dialog.getByRole("radio", { name: "昼の太陽" }).check();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await dialog.getByRole("button", { name: "決める" }).click();
  await expect(page.getByText("1 日量 3.5 錠、総量 49 錠")).toBeVisible();

  await page.getByRole("button", { name: "薬を追加" }).click();
  await page.getByRole("button", { name: /^用法/ }).click();
  await dialog.getByRole("button", { name: "昼は半分" }).click();
  await expect(dialog.getByLabel("昼食後 12:30")).toHaveValue("0.5");
  await dialog.getByRole("button", { name: "決める" }).click();
  await expect(page.getByRole("button", { name: /^用法 朝食後 2 錠/ })).toBeVisible();
});

test("設定の画面で、用法を足し、直してから消す", async ({ page }) => {
  await page.goto("/account/medicines");
  await page.getByRole("link", { name: "よく使う用法" }).click();
  await page.getByRole("button", { name: "用法を追加" }).click();
  const dialog = page.getByRole("dialog");
  // すぐに書き始められるよう、閉じるボタンではなく最初の欄を選ぶ。
  await expect(dialog.getByLabel("用法の名前")).toBeFocused();
  await dialog.getByLabel("用法の名前").fill("週末の薬");
  // 飲む時刻を選ぶまで、保存できない。
  await expect(dialog.getByRole("button", { name: "保存する" })).toBeDisabled();
  await dialog.getByRole("checkbox", { name: "起床時" }).check();
  await dialog.getByRole("radio", { name: "曜日" }).check();
  for (const day of ["土", "日"]) await dialog.getByRole("checkbox", { name: day, exact: true }).check();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("起床時 1", { exact: true })).toBeVisible();
  await expect(page.getByText("毎週 土、日")).toBeVisible();

  await page.getByRole("button", { name: "週末の薬 を修正" }).click();
  await expect(dialog.getByRole("checkbox", { name: "土", exact: true })).toBeChecked();
  await dialog.getByRole("radio", { name: "頓服" }).check();
  await dialog.getByRole("checkbox", { name: "かゆいとき" }).check();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("かゆいとき 1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "週末の薬 を修正" }).click();
  await dialog.getByRole("button", { name: "この用法を消す" }).click();
  await expect(page.getByRole("heading", { name: "週末の薬" })).toHaveCount(0);
});

test("よく使う用法を直した直後に開き直しても、直した内容から始まる", async ({ page }) => {
  await page.goto("/account/dosages");
  await page.getByRole("button", { name: "用法を追加" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("用法の名前").fill("朝の薬");
  await dialog.getByRole("checkbox", { name: "起床時" }).check();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "朝の薬 を修正" }).click();
  await slowReload(page, "/dosage-presets");
  await dialog.getByRole("radio", { name: "頓服" }).check();
  await dialog.getByRole("checkbox", { name: "かゆいとき" }).check();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "朝の薬 を修正" }).click();
  await expect(dialog.getByRole("checkbox", { name: "かゆいとき" })).toBeChecked();
});
