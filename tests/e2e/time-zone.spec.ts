import { expect, setDummy, SINGLE_ACCOUNT, test } from "./dummy.ts";

test("タイムゾーンを一覧から選ぶと、日時の表示が変わる", async ({ page, request }) => {
  await setDummy(request, { display: SINGLE_ACCOUNT });
  await page.goto("/account");
  // ダミーの時点は 2026-04-01T00:00Z。日本では 1 日の朝になる。
  const history = page.getByRole("region", { name: "操作の履歴" }).locator("time").first();
  const lastUsed = page.getByText(/^最後に使った日時/).first();
  await expect(history).toHaveText("2026/04/01 9:00");
  await expect(lastUsed).toContainText("2026年4月1日 9:00");

  const field = page.getByRole("button", { name: /^タイムゾーン/ });
  const dialog = page.getByRole("dialog");
  await expect(field).toContainText("日本標準時 GMT+9");
  await field.click();
  await expect(dialog.getByRole("button", { name: /Asia\/Tokyo/ })).toHaveAttribute("aria-current", "true");
  const search = dialog.getByLabel("地域を探す");
  await search.fill("ない場所");
  await expect(dialog.getByRole("status")).toHaveText("見つかりませんでした");
  // 呼び名でも、全角の英字でも、空白を使っても探せる。
  await search.fill("ハワイ");
  await expect(dialog.getByRole("button", { name: /Pacific\/Honolulu/ })).toBeVisible();
  await search.fill("Ｎｅｗ york");
  await dialog.getByRole("button", { name: /America\/New York/ }).click();

  await expect(dialog).toHaveCount(0);
  await expect(field).toContainText("America/New York");
  await expect(history).toHaveText("2026/03/31 20:00");
  await expect(lastUsed).toContainText("2026年3月31日 20:00");
});

test("時点のない日付は、タイムゾーンが変わってもずれない", async ({ page, request }) => {
  await setDummy(request, { time_zone: { name: "Pacific/Pago_Pago", auto: false, previous: null } });
  await page.goto("/prescriptions/new");
  await page.getByLabel("調剤日").fill("2026-04-02");
  await page.getByRole("button", { name: "薬へ進む" }).click();
  await page.getByLabel("薬の名前").fill("テスト薬");
  await page.getByRole("button", { name: "支払額へ進む" }).click();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("2026年4月2日").first()).toBeVisible();
});

test("近すぎる回を確かめるかを切り替える", async ({ page }) => {
  await page.goto("/account/time");
  const field = page.getByRole("switch", { name: "前の回から間もない回は、飲むかを確かめる" });
  await expect(field).toBeChecked();
  await field.click();
  await expect(field).not.toBeChecked();
  await page.reload();
  await expect(field).not.toBeChecked();
});

test.describe("位置情報から決める", () => {
  // 端末の時計と違う場所にして、どちらから決めたかを見分ける。
  test.use({ timezoneId: "Europe/Paris", geolocation: { latitude: 40.7128, longitude: -74.006 } });

  test("「自動」を選ぶと位置から決め、移動した後に開くと合わせ直す", async ({ context, page }) => {
    await context.grantPermissions(["geolocation"]);
    const sent: string[] = [];
    page.on("request", (request) => sent.push(`${request.url()} ${request.postData() ?? ""}`));
    await page.goto("/account/time");
    await page.getByRole("radio", { name: "自動" }).click();
    const zone = page.getByRole("group", { name: "タイムゾーン", exact: true });
    await expect(zone).toContainText("America/New York");
    await expect(page.getByRole("button", { name: /^タイムゾーン/ })).toHaveCount(0);

    await context.setGeolocation({ latitude: 21.3069, longitude: -157.8583 });
    await page.reload();
    await expect(zone).toContainText("Pacific/Honolulu");
    // 送るのは地域の名前だけで、座標はどこにも送らない。
    expect(sent.filter((request) => request.includes("Pacific/Honolulu"))).toHaveLength(1);
    expect(sent.filter((request) => /latitude|40\.7|157\.8/.test(request))).toEqual([]);

    // 自分で選ぶと、位置では変わらなくなる。
    await page.getByRole("radio", { name: "自分で選ぶ" }).click();
    await expect(page.getByRole("button", { name: /^タイムゾーン/ })).toContainText("Pacific/Honolulu");
    await context.setGeolocation({ latitude: 40.7128, longitude: -74.006 });
    await page.reload();
    await expect(page.getByRole("button", { name: /^タイムゾーン/ })).toContainText("Pacific/Honolulu");
  });

  test("許可されなければ、端末の時計の設定に合わせる", async ({ page }) => {
    await page.goto("/account/time");
    await page.getByRole("radio", { name: "自動" }).click();
    await expect(page.getByRole("group", { name: "タイムゾーン", exact: true })).toContainText("Europe/Paris");
    await expect(page.getByText("端末の時計の設定に合わせました")).toBeVisible();
  });

  test("設定で選んだとき以外は、位置情報の許可を求めない", async ({ page, request }) => {
    await setDummy(request, { time_zone: { name: "Asia/Tokyo", auto: true, previous: null } });
    await page.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = () => document.documentElement.setAttribute("data-asked", "");
    });
    await page.goto("/account/time");
    // 時計の設定に合わせ終わるまで待ってから、たずねなかったことを確かめる。
    await expect(page.getByRole("group", { name: "タイムゾーン", exact: true })).toContainText("Europe/Paris");
    await expect(page.locator("html")).not.toHaveAttribute("data-asked");
  });
});
