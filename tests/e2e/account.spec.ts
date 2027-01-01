import type { Page } from "@playwright/test";
import { expect, setDummy, SINGLE_ACCOUNT, test } from "./dummy.ts";

/** ダミーが受け付ける値。dummy_backend/main.py と合わせる。 */
const PASSWORD = "dummy long password";
const TOTP_CODE = "123456";
const BACKUP_CODE = "AAAA-BBBB-CCCC";

test.beforeEach(({ request }) => setDummy(request, { display: SINGLE_ACCOUNT }));

/** ログイン名とパスワードを入れて送る。 */
async function logIn(page: Page, password: string) {
  await page.getByLabel("ログイン名").fill("admin");
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

test("最初の管理者を作る", async ({ page, request }) => {
  await setDummy(request, { session: "setup" });
  await page.goto("/");
  await page.getByLabel("コード").fill("wrong");
  await page.getByLabel("ログイン名").fill("owner");
  await page.getByLabel(/^パスワード/).fill("long enough password");
  await page.getByLabel("もう一度入力（パスワード）").fill("long enough password");
  await page.getByRole("button", { name: "管理者を作る" }).click();
  await expect(page.getByText("コードが違います")).toBeVisible();

  await page.getByLabel("コード").fill("dummy-code");
  await page.getByRole("button", { name: "管理者を作る" }).click();
  await expect(page.getByText("今日飲む予定はありません")).toBeVisible();
});

test("ログインとログアウトをする", async ({ page, request }) => {
  await setDummy(request, { session: "anonymous" });
  await page.goto("/");
  await logIn(page, "wrong-password");
  await expect(page.getByText(/^入力が違います/)).toBeVisible();

  await logIn(page, PASSWORD);
  await page.getByRole("link", { name: "アカウント" }).click();
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeVisible();
});

test("入れたパスワードを、目のボタンで見せて、また隠す", async ({ page, request }) => {
  await setDummy(request, { session: "anonymous" });
  await page.goto("/");
  const password = page.getByLabel("パスワード");
  await password.fill(PASSWORD);
  await expect(password).toHaveAttribute("type", "password");
  const show = page.getByRole("button", { name: "入力した文字を見せる" });
  await show.click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue(PASSWORD);
  await expect(show).toHaveAttribute("aria-pressed", "true");
  await show.click();
  await expect(password).toHaveAttribute("type", "password");
  // 押しただけでは、フォームを送らない。
  await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeEnabled();
  await expect(page.getByRole("alert").filter({ hasText: "入力が違います" })).toHaveCount(0);
});

test("ログイン名は英字のキーボードで入れてもらい、新しい名前は英数字に限る", async ({ page, request }) => {
  await setDummy(request, { session: "setup" });
  await page.goto("/");
  const name = page.getByLabel("ログイン名");
  await expect(name).toHaveAttribute("inputmode", "email");
  const valid = () => name.evaluate((input: HTMLInputElement) => input.validity.valid);
  for (const [value, expected] of [
    ["花子", false],
    ["hana ko", false],
    ["hana.ko_1-a@b+c", true],
    ["hanako ", true],
  ] as const) {
    await name.fill(value);
    expect(await valid(), value).toBe(expected);
  }
  // 前の版で作った名前でもログインできるように、ログインの欄では文字の種類を調べない。
  await setDummy(request, { session: "anonymous" });
  await page.reload();
  await name.fill("花子");
  expect(await valid()).toBe(true);
  await expect(name).toHaveAttribute("inputmode", "email");
});

test("2 要素認証のコードを、必要なときだけ求める", async ({ page, request }) => {
  await setDummy(request, { session: "anonymous", totp_enabled: true });
  await page.goto("/");
  await expect(page.getByLabel("2 要素認証のコード")).toHaveCount(0);
  await logIn(page, PASSWORD);
  await page.getByLabel("2 要素認証のコード").fill("000000");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.getByText(/^入力が違います/)).toBeVisible();
  await page.getByLabel("2 要素認証のコード").fill(TOTP_CODE);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.getByText("今日飲む予定はありません")).toBeVisible();
});

test("管理者が決めたパスワードを、最初に変えさせる", async ({ page, request }) => {
  await setDummy(request, { must_change_password: true });
  await page.goto("/users");
  await expect(page.getByRole("heading", { name: "パスワードを決める" })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await page.getByLabel("今のパスワード").fill(PASSWORD);
  await page.getByLabel(/^新しいパスワード/).fill("quiet river morning");
  await page.getByLabel("もう一度入力（新しいパスワード）").fill("quiet river morning");
  await page.getByRole("button", { name: "パスワードを変える" }).click();
  await expect(page.getByRole("heading", { name: "利用者の管理" })).toBeVisible();
});

test("復旧コードを保存するまで先に進ませない", async ({ page, request }) => {
  await setDummy(request, { needs_recovery_code: true });
  await page.goto("/");
  await page.getByRole("button", { name: "復旧コードを表示する" }).click();
  await expect(page.getByText(BACKUP_CODE)).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await page.getByRole("button", { name: "保存しました" }).click();
  await expect(page.getByText("今日飲む予定はありません")).toBeVisible();
});

test("なくした復旧コードを作り直す", async ({ page, request }) => {
  await page.goto("/account");
  await expect(page.getByRole("region", { name: "ログイン中の端末" })).toBeVisible();
  await expect(page.getByRole("region", { name: "復旧コード" })).toHaveCount(0);

  await setDummy(request, { recovery_code_required: true });
  await page.reload();
  const section = page.getByRole("region", { name: "復旧コード" });
  await section.getByRole("button", { name: "復旧コードを作り直す" }).click();
  await expect(section.getByText(BACKUP_CODE)).toBeVisible();
  await section.getByRole("button", { name: "保存しました" }).click();
  await expect(section.getByText(BACKUP_CODE)).toHaveCount(0);
});

test("本人確認をしてから 2 要素認証を有効にする", async ({ page, request }) => {
  await setDummy(request, { verified: false });
  await page.goto("/account");
  const section = page.getByRole("region", { name: "2 要素認証" });
  const dialog = page.getByRole("dialog", { name: "本人確認" });
  const start = section.getByRole("button", { name: "2 要素認証を有効にする" });

  // やめたら何も起きず、もう一度試せる。
  await start.click();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(dialog).toBeHidden();
  await expect(section.getByText("本人確認が必要です")).toBeVisible();

  await start.click();
  await dialog.getByLabel("パスワード").fill("wrong");
  await dialog.getByRole("button", { name: "確認する" }).click();
  await expect(dialog.getByText(/^入力が違います/)).toBeVisible();
  await dialog.getByLabel("パスワード").fill(PASSWORD);
  await dialog.getByRole("button", { name: "確認する" }).click();

  // 本人確認の後は、ボタンを押し直さなくても続きに進む。
  await expect(section.getByRole("img", { name: "認証アプリで読み取る QR コード" })).toBeVisible();
  await section.getByLabel("2 要素認証のコード").fill(TOTP_CODE);
  await section.getByRole("button", { name: "有効にする", exact: true }).click();
  await expect(section.getByText(BACKUP_CODE)).toBeVisible();
  await section.getByRole("button", { name: "保存しました" }).click();
  await expect(section.getByText("有効です")).toBeVisible();

  await section.getByRole("button", { name: "2 要素認証をやめる" }).click();
  await expect(start).toBeVisible();
});

test("使える言語が 1 つの間は、言語を選ぶ欄を見せない", async ({ context, page, baseURL }) => {
  // 書き換えられた Cookie の値は使わず、日本語で表示する。
  await context.addCookies([{ name: "medoteh_locale", value: "../en", url: baseURL! }]);
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "表示" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByLabel("言語")).toHaveCount(0);
  await expect
    .poll(async () => (await context.cookies()).find(({ name }) => name === "medoteh_locale")?.value)
    .toBe("ja");
});

test("ほかの端末をログアウトさせ、履歴を見る", async ({ page }) => {
  await page.goto("/account");
  const devices = page.getByRole("region", { name: "ログイン中の端末" });
  await expect(devices.getByRole("listitem")).toHaveCount(3);
  await expect(devices.getByText("Android / Chrome（この端末）")).toBeVisible();
  await devices.getByRole("button", { name: "端末 2 をログアウトさせる" }).click();
  await expect(devices.getByRole("listitem")).toHaveCount(2);
  await devices.getByRole("button", { name: "ほかの端末をすべてログアウトさせる" }).click();
  await expect(devices.getByRole("listitem")).toHaveCount(1);

  const history = page.getByRole("region", { name: "操作の履歴" });
  await expect(history.getByText(/パスワードの再設定（管理者による操作）/)).toBeVisible();
});

test("アカウントを削除する", async ({ page }) => {
  await page.goto("/account");
  await expect(page.getByText("medoteh v1.2.3")).toBeVisible();
  const section = page.getByRole("region", { name: "アカウントを削除する" });
  const button = section.getByRole("button", { name: "アカウントを削除する" });
  await expect(button).toBeDisabled();
  await section.getByLabel("削除することを確認しました").check();
  await button.click();
  await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeVisible();
});

test("管理者による変更を本人に知らせる", async ({ page, request }) => {
  await setDummy(request, { password_was_reset: true });
  await page.goto("/");
  const notice = page.getByText(/管理者があなたのパスワードか 2 要素認証を変えました/);
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "確認しました" }).click();
  await expect(notice).toBeHidden();
});

test("アカウントを追加し、停止、昇格、削除、取り消しをする", async ({ page }) => {
  await page.goto("/account");
  await page.getByRole("link", { name: "利用者の管理" }).click();
  await page.getByLabel("ログイン名").fill("family");
  await page
    .getByLabel(/^最初のパスワード/)
    .last()
    .fill("given by someone else");
  await page.getByLabel("もう一度入力（最初のパスワード）").last().fill("given by someone else");
  await page.getByRole("button", { name: "アカウントを追加" }).click();
  await expect(page.getByRole("status")).toHaveText("family を追加しました");

  // 自分自身を操作するボタンは出ないので、どのボタンも追加した人の 1 つだけになる。
  await page.getByRole("button", { name: "停止する" }).click();
  await expect(page.getByText("停止中", { exact: true })).toBeVisible();

  await page.getByText("その他の操作").click();
  await expect(page.getByRole("button", { name: "管理者にする" })).toBeDisabled();
  await page.getByLabel("family への操作を確認しました").check();
  await page.getByRole("button", { name: "管理者にする" }).click();
  await expect(page.getByText("管理者", { exact: true })).toHaveCount(2);

  // 確認は操作ごとに求める。続けて押し間違えることを防ぐ。
  await expect(page.getByRole("button", { name: "削除する" })).toBeDisabled();
  await page.getByLabel("family への操作を確認しました").check();
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page.getByText("2026年5月1日 に完全に消えます")).toBeVisible();
  await page.getByRole("button", { name: "削除を取り消す" }).click();
  await expect(page.getByText(/に完全に消えます/)).toHaveCount(0);
});

test("自己署名の危険を管理者に知らせる", async ({ page, request }) => {
  await setDummy(request, { certificate: "self_signed" });
  await page.goto("/users");
  await expect(page.getByText(/^自己署名証明書を使っています/)).toBeVisible();
});

test("新しいパスワードは、2 回とも同じでなければ変えられない", async ({ page }) => {
  await page.goto("/account");
  const change = page.getByRole("region", { name: "パスワードを変える" });
  const first = change.getByLabel(/^新しいパスワード/);
  const second = change.getByLabel("もう一度入力（新しいパスワード）");
  const submit = change.getByRole("button", { name: "パスワードを変える" });
  let requests = 0;
  page.on("request", (request) => (requests += Number(request.url().endsWith("/account/password"))));
  /** 2 回目の欄に出る、誤りの理由。 */
  const reason = () => second.evaluate((input: HTMLInputElement) => input.validationMessage);

  await change.getByLabel("今のパスワード").fill(PASSWORD);
  await first.fill("quiet river morning");
  await second.fill("quiet river mornin");
  await submit.click();
  await expect(second).toBeFocused();
  expect(await reason()).toBe("2 回のパスワードが違います");
  await second.fill("quiet river morning");
  expect(await reason()).toBe("");
  // 1 回目を後から変えたときも、違いに気づく。
  await first.fill("quiet river evening");
  await submit.click();
  expect(await reason()).toBe("2 回のパスワードが違います");
  expect(requests).toBe(0);

  const sent = page.waitForRequest("**/api/v1/account/password");
  await second.fill("quiet river evening");
  await submit.click();
  expect((await sent).postDataJSON()).toEqual({ currentPassword: PASSWORD, newPassword: "quiet river evening" });
  await expect(page.getByText("パスワードを変えました")).toBeVisible();
});

test("分類から選ぶ見せ方でも、設定の最初の画面からログアウトできる", async ({ page, request }) => {
  await setDummy(request, { display: { ...SINGLE_ACCOUNT, accountLayout: "grouped" } });
  await page.goto("/account");
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeVisible();
});
