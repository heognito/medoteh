import type { Page } from "@playwright/test";
import { qrImage } from "../../scripts/preview/qr-image.ts";
import {
  ACTIVE_NOTIFICATIONS,
  addPasskey,
  addUntaken,
  addWaiting,
  codeMedication,
  codeOriginal,
  codeRecord,
  expect,
  importRecord,
  setDummy,
  SINGLE_ACCOUNT,
  test,
} from "./dummy.ts";

/** 確かめる画面の大きさ。いちばん小さいものが、対応する最小の大きさである（R-52a）。 */
const SIZES = [
  { name: "最小の縦長", width: 320, height: 480 },
  { name: "最小の横長", width: 480, height: 320 },
  { name: "細長い縦長", width: 360, height: 800 },
  { name: "横にしたスマホ", width: 844, height: 390 },
  { name: "小さい正方形", width: 480, height: 480 },
  { name: "開いた折りたたみ", width: 720, height: 780 },
  { name: "縦のタブレット", width: 820, height: 1180 },
  { name: "正方形", width: 1080, height: 1080 },
  { name: "PC", width: 1440, height: 900 },
  { name: "細長い横長", width: 2560, height: 1080 },
] as const;

const API = "http://127.0.0.1:3101/api/v1/prescriptions";

/** 札が多く並ぶ用法。 */
const DOSAGE = {
  kind: "scheduled",
  mealRelation: "just_before_meal",
  doses: ["wake", "morning", "noon", "evening", "bedtime"].map((slot) => ({ slot, timing: null, amount: "0.5" })),
  dayRule: "weekdays",
  weekdays: ["mon", "tue", "wed", "thu", "fri", "sat"],
};

/** 折り返せる場所の少ない長い名前を含む記録。 */
const RECORD = {
  kind: "visit",
  visitedOn: "2026-04-02",
  dispensedOn: "2026-04-02",
  hospital: "テスト大学医学部附属テスト総合医療センター",
  pharmacy: "テスト薬局テスト駅前店",
  conditions: ["とても長い名前のテスト用の症状"],
  hospitalPaidYen: 1200,
  pharmacyPaidYen: 800,
  note: "",
  medications: ["テスト錠 5mg", "TestMedicineWithAVeryLongUnbreakableName500mg", "テスト市販薬"].map((name, index) => ({
    id: null,
    kind: index === 2 ? "otc" : "prescription",
    name,
    dosageForm: index === 1 ? "as_needed" : "internal",
    doseAmount: "3",
    unit: { code: "capsule", name: null },
    dosage: index === 0 ? DOSAGE : null,
    usage: "毎食後",
    days: 7,
    totalOverride: ["126", "21", null][index],
    acquired: index !== 2,
    shop: null,
    purchasedOn: null,
    paidYen: null,
    tracking: { firstDoseAt: null },
  })),
};

/** 画面からはみ出した要素、メニューに隠れる要素、小さすぎるボタンを探す。 */
const findProblems = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const { clientWidth: width, clientHeight: height, scrollWidth } = document.documentElement;
    if (scrollWidth > width) problems.push(`横に ${scrollWidth - width}px はみ出す`);
    scrollTo(0, document.documentElement.scrollHeight);
    const nav = document.querySelector("nav")?.getBoundingClientRect();
    if (nav && (nav.width * nav.height) / (width * height) > 0.18) problems.push("メニューが場所を取りすぎる");
    for (const element of document.querySelectorAll("main *, dialog, dialog *")) {
      // 印刷するシールの高さを測るためだけの写しは、画面に見えない。表紙の絵は、わざと枠より広く描いている。
      if (element.closest("nav, .print-measure, .cover-art")) continue;
      const box = element.getBoundingClientRect();
      // 下のメニューの分だけ空けた、中身のない余白は対象にしない。
      if (box.width === 0 || (element.childElementCount === 0 && element.matches("div"))) continue;
      const name = `${element.tagName} ${element.textContent?.slice(0, 20)}`;
      if (box.left < -1 || box.right > width + 1) problems.push(`切れる: ${name}`);
      // ダイアログはメニューの上に重なり、中だけでスクロールする。
      if (element.closest("dialog")) continue;
      // 左に置いたメニューの下に入ると、スクロールしても見えない。
      if (nav && nav.height > nav.width && box.left < nav.right - 1) problems.push(`横のメニューに隠れる: ${name}`);
      // 一番下まで送ったときに隠れていれば、押す方法がない。
      if (nav && nav.width >= nav.height && box.bottom > nav.top + 1) problems.push(`下のメニューに隠れる: ${name}`);
    }
    scrollTo(0, 0);
    return problems;
  });

for (const { name, width, height } of SIZES) {
  test(`${name}（${width}×${height}）で、どの画面も崩れない`, async ({ page, request }, { project }) => {
    test.skip(project.name === "phone", "大きさはここで決めるので、1 回だけ動かす");
    await page.setViewportSize({ width, height });
    await request.post(API, { data: RECORD });
    /** 今の画面を調べる。 */
    const check = async (screen: string) => {
      await page.evaluate(() => document.fonts.ready);
      expect.soft(await findProblems(page), screen).toEqual([]);
    };

    await page.goto("/");
    await page.getByText("時刻の決まっていない薬").waitFor();
    await check("今日");
    // 「飲んだ」ボタンと、2 つの残量が増える。
    await request.put(API.replace("prescriptions", "account/stock"), { data: { manual: true, overdueMinutes: 120 } });
    // 残量のずれの知らせも出す。
    const missed = ["2026-03-30", "2026-03-31"].map((day) => ({ at: `${day}T13:00:00.000Z`, amount: "0.5" }));
    await addUntaken(request, 1, ...missed);
    await page.reload();
    await page.getByText("1 回ずつ答える").click();
    await page.getByRole("button", { name: "テスト錠 5mg を飲んだ" }).first().click();
    await page.getByRole("button", { name: /取り消す/ }).waitFor();
    await check("今日（手動）");
    // 移った後に近すぎる回の確認も出す。
    const waiting = { at: "2026-04-01T13:00:00.000Z", previousAt: "2026-04-01T12:00:00.000Z", amount: "0.5" };
    await addWaiting(request, 1, waiting);
    await setDummy(request, {
      times_moved: true,
      time_zone: { name: "America/Argentina/ComodRivadavia", auto: false, previous: "Asia/Tokyo" },
    });
    await page.reload();
    await page.getByRole("region", { name: "前の回から間もない薬があります" }).waitFor();
    await check("今日（移った日）");
    await page.goto("/prescriptions");
    await page.getByRole("link", { name: /テスト大学/ }).waitFor();
    await check("一覧");
    await page.getByRole("link", { name: /テスト大学/ }).click();
    await page.getByText("手動", { exact: true }).waitFor();
    await page.getByText("1 回ずつ答える").click();
    await check("詳細");
    // 切り替え先の候補に、長い名前を並べる。
    const target = await (await request.post(API, { data: RECORD })).json();
    await page.getByRole("button", { name: "テスト錠 5mg: この薬をやめる" }).click();
    await page.getByLabel("切り替え先の記録").selectOption(String(target.id));
    await check("薬をやめる");
    await page.getByRole("dialog").getByRole("button", { name: "やめる", exact: true }).click();
    await page.getByRole("region", { name: "テスト錠 5mg の服用の中止" }).waitFor();
    await check("詳細（中止）");
    await page.goto("/prescriptions/new");
    await page.getByLabel("調剤日").fill("2026-04-02");
    await page.getByRole("button", { name: "薬へ進む" }).click();
    await page.getByLabel("薬の名前").fill(RECORD.medications[1]!.name);
    await page.getByLabel("総量（空なら自動で計算）").fill("14");
    // 日付が古いと、初めは数えないことになっている。
    await page.getByRole("checkbox", { name: "残量を数える" }).check();
    await page.getByRole("button", { name: "支払額へ進む" }).click();
    await page.getByRole("button", { name: "保存する" }).click();
    await page.getByRole("dialog", { name: "前の薬をやめますか？" }).waitFor();
    await check("前の薬をやめるか");
    await page.goto("/prescriptions/new");
    await page.getByLabel("調剤日").fill("2026-04-02");
    await check("入力-記録");
    await page.getByRole("button", { name: "薬へ進む" }).click();
    await page.getByLabel("薬の名前").fill(RECORD.medications[1]!.name);
    await page.getByRole("button", { name: "薬を追加" }).click();
    await check("入力-薬");
    await page.getByRole("button", { name: /^単位/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "カプセル" }).waitFor();
    await check("単位を選ぶ");
    await page.getByRole("dialog").getByRole("button", { name: "カプセル" }).click();
    // 幅が足りないと、名前が 1 文字ずつ折り返して縦に伸びる。
    expect.soft((await page.getByRole("button", { name: "単位 カプセル" }).boundingBox())!.height).toBeLessThan(60);
    await page.getByRole("button", { name: /^用法/ }).click();
    for (const time of ["朝", "夕"]) await page.getByRole("checkbox", { name: time, exact: true }).check();
    await page.getByRole("radio", { name: "曜日" }).check();
    await check("用法（決まった時）");
    await page.getByRole("radio", { name: "頓服" }).check();
    await check("用法（頓服）");
    // QR から読んだ内容。知らせとボタンが、最も多く出る形にする。
    const long = RECORD.medications[1]!.name;
    const medications = [
      codeMedication({ name: long }),
      codeMedication({ unit: { code: null, name: "ブリスター", icon: "tablet" } }),
    ];
    const { hospital, pharmacy } = RECORD;
    const warnings = ["other_version", "missing_form", "kept_in_original"] as const;
    const patient = { name: "見本 太郎", isHolder: null };
    await setDummy(request, {
      code_records: [
        codeRecord({ hospital, pharmacy, medications, patient, warnings: [...warnings] }),
        codeRecord({ registered: { id: target.id, trashed: true } }),
      ],
    });
    await page.goto("/prescriptions/import");
    await check("QR の画像を選ぶ");
    const image = (content: string) => ({ name: "qr.png", mimeType: "image/png", buffer: qrImage([content]) });
    await page.getByLabel("画像を選ぶ").setInputFiles(image("JAHISTC08\n911,1,12,1"));
    await page.getByText("12 枚中 1 枚を読みました").waitFor();
    await check("分かれた QR の途中");
    await page.getByRole("button", { name: "カメラで読む" }).click();
    await page.getByLabel("使うカメラ").waitFor();
    await check("QR をカメラで読む");
    await page.getByRole("button", { name: "やめる" }).click();
    await page.getByRole("button", { name: "最初からやり直す" }).click();
    await page.getByLabel("画像を選ぶ").setInputFiles(image("JAHISTC08"));
    await page.getByRole("heading", { name: "2 件の記録が見つかりました" }).waitFor();
    await check("QR の内容");
    await page.getByRole("button", { name: /確かめて登録する/ }).click();
    await page.getByRole("button", { name: "薬へ進む" }).click();
    await check("QR の内容の確認");
    await setDummy(request, { original: codeOriginal });
    await page.goto(`/prescriptions/${await importRecord(request)}`);
    await page.getByRole("link", { name: "QR の原文を見る" }).click();
    const summary = page.locator("summary", { hasText: "元の文字を表示" });
    expect.soft((await summary.boundingBox())!.height, "開く行の高さ").toBeGreaterThanOrEqual(44);
    await summary.click();
    await check("QR の原文");
    await page.goto("/prescriptions/print");
    await page.getByRole("button", { name: "表示中をすべて選ぶ" }).click();
    await check("印刷する記録の選択");
    await page.getByRole("button", { name: "印刷の設定へ進む" }).click();
    await page.getByRole("button", { name: "すべて黒塗りにする" }).click();
    await expect(page.getByRole("button", { name: "印刷する" })).toBeEnabled();
    await check("印刷の設定と見本");
    await page.goto("/account");
    await page.getByRole("link", { name: "薬の入力" }).waitFor();
    await check("アカウント（分類の一覧）");
    await page.goto("/account/medicines");
    await page.getByLabel("持ち主の氏名").waitFor();
    await check("アカウント（薬の入力）");
    await setDummy(request, { recovery_code_required: true });
    await page.goto("/account/account");
    await page.getByRole("link", { name: "復旧コード" }).waitFor();
    await check("アカウント（アカウント）");
    await page.goto("/account/account/devices");
    await page.getByRole("button", { name: "端末 2 をログアウトさせる" }).waitFor();
    await check("アカウント（ログイン中の端末）");
    await addPasskey(request, `長い名前のパスキー${"long".repeat(8)}`);
    await page.goto("/account/account/passkeys");
    await page.getByRole("button", { name: /^長い名前.* を消す$/ }).waitFor();
    await check("アカウント（パスキー）");
    await setDummy(request, { display: SINGLE_ACCOUNT });
    await page.goto("/account");
    await page.getByRole("radio", { name: "ひだまり" }).waitFor();
    await check("アカウント");
    await page.getByRole("button", { name: /^タイムゾーン/ }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Asia\/Tokyo/ })
      .waitFor();
    await check("タイムゾーンを選ぶ");
    await page.goto("/account/timings");
    await page.getByRole("button", { name: "朝食後 8:00" }).waitFor();
    await check("服用の時刻");
    await page.getByRole("button", { name: "時刻を追加" }).click();
    await check("時刻を追加");
    await page.goto("/account/dosages");
    await page.getByRole("button", { name: "用法を追加" }).click();
    await page.getByRole("checkbox", { name: "昼", exact: true }).check();
    await check("用法を追加");
    await page.goto("/account/units");
    await page.getByRole("button", { name: "単位を追加" }).click();
    await check("単位を追加");
    // 警告、落ちた理由、API キーの欄が、すべて出る形にする。
    const connection = { organization: null, project: null, timeoutSeconds: 60, hasApiKey: true } as const;
    const baseUrl = "http://a-very-long-host-name-without-breaks.home.example:11434/v1";
    await setDummy(request, {
      ai: {
        enabled: true,
        access: "browser",
        connection: { service: "openai", baseUrl, model: "sample-model-with-a-very-long-name", ...connection },
        check: { at: "2026-04-01T00:00:00.000Z", failure: "address_not_allowed" },
      },
    });
    await page.goto("/account/ai");
    await page.getByLabel("組織 ID").waitFor();
    await check("用法の AI 自動判別");
    const failed = { at: "2026-04-01T00:00:00.000Z", failure: "address_not_allowed" } as const;
    const smtp = { ...ACTIVE_NOTIFICATIONS.smtp, security: "none" } as const;
    await setDummy(request, { notifications: { ...ACTIVE_NOTIFICATIONS, smtp, lastResult: failed } });
    await page.goto("/account/notifications");
    await page.getByLabel("知らせ始める残り").waitFor();
    await check("通知");
    await page.goto("/account/smtp");
    await page.getByRole("note").waitFor();
    await check("メールサーバー");
    await page.goto("/account/licenses");
    await page.getByRole("link", { name: /libsample/ }).click();
    await page.getByRole("region", { name: "LICENSE" }).waitFor();
    await check("ライセンスの文");
    await page.goBack();
    await page.getByRole("link", { name: /libsample/ }).waitFor();
    await check("ライセンスの一覧");
    await page.goto("/users");
    await page.getByLabel("ログイン名").waitFor();
    await check("利用者の管理");
    await setDummy(request, { session: "anonymous" });
    await page.goto("/");
    await page.getByLabel("パスワード").waitFor();
    await check("ログイン");
  });
}

for (const { name, width, height } of SIZES) {
  test(`${name}（${width}×${height}）で、記録を追加するボタンが浮き、何も隠さない`, async ({ page, request }, {
    project,
  }) => {
    test.skip(project.name === "phone", "大きさはここで決めるので、1 回だけ動かす");
    await page.setViewportSize({ width, height });
    // 広い画面では 1 行に 3 件が並ぶので、どの大きさでもスクロールする数にする。
    for (let index = 0; index < 24; index++) await request.post(API, { data: RECORD });
    await page.goto("/prescriptions");
    const records = page.getByRole("main").getByRole("listitem");
    await expect(records).toHaveCount(24);
    const add = page.getByRole("link", { name: "記録を追加" });
    await expect(add).toHaveCount(1);

    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect(add).toHaveCount(2);
    const floating = add.last();
    const box = (await floating.boundingBox())!;
    const menu = (await page.getByRole("navigation").boundingBox())!;
    const last = (await records.last().boundingBox())!;
    // 一番下まで送れば、最後の記録も、メニューも、ボタンと重ならない。
    expect(last.y + last.height).toBeLessThanOrEqual(box.y);
    expect(box.x).toBeGreaterThanOrEqual(menu.width < menu.height ? menu.x + menu.width : 0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(menu.width < menu.height ? height : menu.y);

    // 途中まで戻しても、同じ場所にある。元のボタンが見えたら消える。
    await page.evaluate(() => scrollBy(0, -100));
    expect(await floating.boundingBox()).toEqual(box);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(add).toHaveCount(1);

    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect(add).toHaveCount(2);
    await floating.click();
    await expect(page).toHaveURL("/prescriptions/new");
  });
}

test("メニューの名前が入らなければ省略し、重ねるか長押しすると全体を見せる", async ({ page }, { project }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/");
  const link = page.getByRole("link", { name: "アカウント" });
  const label = link.locator("span").first();
  const tip = link.locator("[data-tip]");
  const box = (await link.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];

  /** 指で押し、`hold` ミリ秒後に離す。`during` は離す前に呼ぶ。 */
  const touch = async (hold: number, during?: () => Promise<void>) => {
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.waitForTimeout(hold);
    await during?.();
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };

  // 名前が入っていれば、吹き出しは要らない。
  if (project.name === "pc") {
    await link.hover();
    await expect(tip).toHaveCount(0);
    await page.mouse.move(400, 200);
  }

  // 端末の文字を大きくしたときと同じように、文字だけを大きくする。
  await label.evaluate((element) => (element.style.fontSize = "24px"));
  const lines = await label.evaluate(
    (element) => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight),
  );
  expect(lines).toBeLessThan(1.8);
  expect(await label.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);

  if (project.name === "pc") {
    await link.hover();
    await expect(tip).toHaveText("アカウント");
    await expect(tip).toBeInViewport({ ratio: 1 });
    await page.mouse.move(400, 200);
    await expect(tip).toHaveCount(0);
  } else {
    await touch(700, async () => {
      await expect(tip).toHaveText("アカウント");
      await expect(tip).toBeInViewport({ ratio: 1 });
    });
    // 名前を見るための長押しでは、画面を移らない。
    await expect(tip).toHaveCount(0);
    await expect(page).toHaveURL("/");
    await touch(50);
    await expect(page).toHaveURL("/account");
  }
});
