import { ACTIVE_NOTIFICATIONS, expect, receivedSmtp, setDummy, test } from "./dummy.ts";

test("メールサーバーと宛先を決めると、テストメールを送れる", async ({ page, request }) => {
  await page.goto("/account/notifications");
  const toggle = page.getByRole("switch", { name: "メールで知らせる" });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText("メールサーバーがまだありません")).toBeVisible();
  await expect(page.getByRole("button", { name: "テストメールを送る" })).toHaveCount(0);

  await page.getByRole("link", { name: "メールサーバー" }).click();
  // 設定する画面そのものでは、別の画面を開くようには案内しない。
  await expect(page.getByText("下で設定すると送れます")).toBeVisible();
  await page.getByLabel("サーバーの名前").fill("mail.test");
  const port = page.getByLabel("ポート");
  await expect(port).toHaveValue("465");
  await page.getByRole("radio", { name: "途中から（STARTTLS）" }).check();
  await expect(port).toHaveValue("587");
  await page.getByLabel("ユーザー名", { exact: true }).fill("me");
  await page.getByLabel("メールサーバーのパスワード").fill("sample password");
  await page.getByLabel("差出人のアドレス").fill("me@mail.test");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("通知を受け取るアドレスがまだありません")).toBeVisible();
  expect(await receivedSmtp(request)).toEqual({
    host: "mail.test",
    port: 587,
    security: "starttls",
    userName: "me",
    password: "sample password",
    sender: "me@mail.test",
  });

  await page.getByRole("link", { name: "前の画面に戻る" }).click();
  await page.getByLabel("通知を受け取るアドレス").fill("me@mail.test");
  await page.getByRole("button", { name: "アドレスを保存する" }).click();
  await expect(page.getByText("まだ送っていません")).toBeVisible();
  await page.getByRole("button", { name: "テストメールを送る" }).click();
  await expect(page.getByText("最後のメールを送れました")).toBeVisible();
});

test("パスワードは見せず、つなぐ相手を変えたときだけ入れ直してもらう", async ({ page, request }) => {
  await setDummy(request, { notifications: ACTIVE_NOTIFICATIONS });
  await page.goto("/account/smtp");
  const password = page.getByLabel("メールサーバーのパスワード");
  await expect(password).toHaveValue("");
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveAttribute("placeholder", /登録済み/);
  await page.getByLabel("差出人のアドレス").fill("other@mail.test");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect.poll(async () => (await receivedSmtp(request))?.["sender"]).toBe("other@mail.test");
  expect(await receivedSmtp(request)).not.toHaveProperty("password");

  await expect(password).not.toHaveAttribute("required");
  await page.getByLabel("サーバーの名前").fill("other.test");
  await expect(password).toHaveAttribute("required");
  await page.getByLabel("ユーザー名とパスワードで認証する").uncheck();
  await expect(password).toHaveCount(0);
  await page.getByRole("button", { name: "保存する" }).click();
  await expect.poll(async () => (await receivedSmtp(request))["userName"]).toBeNull();
});

test("暗号化しない設定には警告を出し、自分で決めたポートは変えない", async ({ page }) => {
  await page.goto("/account/smtp");
  await expect(page.getByRole("note")).toHaveCount(0);
  await page.getByLabel("ポート").fill("2525");
  await page.getByRole("radio", { name: "しない" }).check();
  await expect(page.getByRole("note")).toContainText("暗号化されません");
  await expect(page.getByLabel("ポート")).toHaveValue("2525");
});

test("送れなかった理由を見せる", async ({ page, request }) => {
  await setDummy(request, { notifications: ACTIVE_NOTIFICATIONS, mail_failure: "unauthorized" });
  await page.goto("/account/notifications");
  await page.getByRole("button", { name: "テストメールを送る" }).click();
  await expect(page.getByText("最後のメールを送れませんでした")).toBeVisible();
  await expect(page.getByText("認証に失敗しました")).toBeVisible();
});

test("ON にするには本人確認が要り、知らせる内容はすぐに保存される", async ({ page, request }) => {
  await setDummy(request, { notifications: { ...ACTIVE_NOTIFICATIONS, enabled: false }, verified: false });
  await page.goto("/account/notifications");
  await page.getByRole("switch", { name: "メールで知らせる" }).click();
  const dialog = page.getByRole("dialog", { name: "本人確認" });
  await dialog.getByLabel("パスワード").fill("dummy long password");
  await dialog.getByRole("button", { name: "確認する" }).click();
  await expect(page.getByRole("switch", { name: "メールで知らせる" })).toBeChecked();

  await page.getByLabel("知らせ始める残り").selectOption("7");
  await expect(page.getByLabel("知らせ始める残り")).toBeEnabled();
  await expect(page.getByRole("switch", { name: "メールに薬の名前を入れる" })).toBeChecked();
  await page.getByRole("switch", { name: "メールに薬の名前を入れる" }).click();
  await expect(page.getByRole("switch", { name: "メールに薬の名前を入れる" })).not.toBeChecked();
  await page.getByRole("switch", { name: "服薬の時刻" }).click();
  await expect(page.getByRole("switch", { name: "服薬の時刻" })).not.toBeChecked();
  await page.reload();
  await expect(page.getByLabel("知らせ始める残り")).toHaveValue("7");
  await expect(page.getByRole("switch", { name: "メールに薬の名前を入れる" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "服薬の時刻" })).not.toBeChecked();
  await page.getByRole("switch", { name: "残りが少ない薬" }).click();
  await expect(page.getByLabel("知らせ始める残り")).toHaveCount(0);
});

test("メールサーバーの設定を消せる", async ({ page, request }) => {
  await setDummy(request, { notifications: ACTIVE_NOTIFICATIONS });
  await page.goto("/account/smtp");
  await page.getByRole("button", { name: "メールサーバーの設定を消す" }).click();
  await expect(page.getByText("メールサーバーがまだありません")).toBeVisible();
  await expect(page.getByLabel("サーバーの名前")).toHaveValue("");
  await expect(page.getByRole("button", { name: "メールサーバーの設定を消す" })).toHaveCount(0);
});
