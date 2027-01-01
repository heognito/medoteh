import type { Page } from "@playwright/test";
import { expect, setDummy, test } from "./dummy.ts";

/**
 * 指紋などで本人を確かめる、仮の端末をブラウザにつなぐ。
 * @returns 本人確認の成否を変える関数
 */
async function attachDevice(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send("WebAuthn.enable");
  const { authenticatorId } = await client.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return (isUserVerified: boolean) =>
    client.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified }).then(() => undefined);
}

const register = (page: Page) => page.getByRole("button", { name: "この端末をパスキーとして登録する" });
const list = (page: Page) => page.getByRole("main").getByRole("listitem");

test("端末をパスキーとして登録し、それだけでログインする", async ({ page }) => {
  await attachDevice(page);
  await page.goto("/account/account/passkeys");
  await expect(page.getByText("まだ登録していません。")).toBeVisible();
  await register(page).click();
  await expect(page.getByRole("status")).toContainText("登録しました");
  await expect(list(page)).toHaveCount(1);
  await expect(list(page)).toContainText("まだ使っていません");
  await expect(page.getByText(/2 要素認証も有効にすることを勧めます/)).toBeVisible();
  // 同じ端末には 2 つ作れない。
  await register(page).click();
  await expect(page.getByText("この端末は、もう登録してあります")).toBeVisible();

  await page.goto("/account");
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await page.getByRole("button", { name: "パスキーでログイン" }).click();
  await expect(page.getByRole("button", { name: "ログアウト", exact: true })).toBeVisible();
});

test("名前を変え、消す。消したパスキーではログインできない", async ({ page, request }) => {
  await attachDevice(page);
  await page.goto("/account/account/passkeys");
  await register(page).click();
  await page.getByRole("button", { name: "Android / Chrome の名前を変える" }).click();
  const dialog = page.getByRole("dialog", { name: "名前を変える" });
  await dialog.getByLabel("パスキーの名前").fill("自分の電話");
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(list(page)).toContainText("自分の電話");
  await page.getByRole("button", { name: "自分の電話 を消す" }).click();
  await expect(page.getByRole("status")).toContainText("自分の電話 を消しました");
  await expect(list(page)).toHaveCount(0);

  await setDummy(request, { session: "anonymous" });
  await page.goto("/");
  await page.getByRole("button", { name: "パスキーでログイン" }).click();
  await expect(page.getByText(/^このパスキーは使えませんでした/)).toBeVisible();
});

test("重要な操作の前の本人確認に、パスキーを使う", async ({ page, request }) => {
  const setVerified = await attachDevice(page);
  await setDummy(request, { verified: false });
  await page.goto("/account/account/passkeys");
  const dialog = page.getByRole("dialog", { name: "本人確認" });
  await register(page).click();
  // まだ 1 つもなければ、パスワードだけを求める。
  await expect(dialog.getByRole("button", { name: "パスキーで確認する" })).toHaveCount(0);
  await dialog.getByLabel("パスワード").fill("dummy long password");
  await dialog.getByRole("button", { name: "確認する", exact: true }).click();
  await expect(list(page)).toHaveCount(1);

  await setDummy(request, { verified: false });
  await page.goto("/account/account/totp");
  await page.getByRole("button", { name: "2 要素認証を有効にする" }).click();
  // 端末が本人を確かめられなければ、進まない。
  await setVerified(false);
  await dialog.getByRole("button", { name: "パスキーで確認する" }).click();
  await expect(dialog.getByText(/^パスキーを使えませんでした/)).toBeVisible();
  await setVerified(true);
  await dialog.getByRole("button", { name: "パスキーで確認する" }).click();
  await expect(page.getByRole("img", { name: "認証アプリで読み取る QR コード" })).toBeVisible();
});

test("使えないアドレスでは理由を伝え、ログインのボタンを出さない", async ({ page, request }) => {
  // IP アドレスで開く。
  await setDummy(request, { passkey_domain: null });
  await page.goto("http://127.0.0.1:3100/account/account/passkeys");
  await expect(page.getByText(/^IP アドレスで開いているので/)).toBeVisible();
  await expect(register(page)).toHaveCount(0);
  await setDummy(request, { session: "anonymous" });
  await page.reload();
  await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "パスキーでログイン" })).toHaveCount(0);
});

test("ほかのドメイン名で登録したパスキーは、使えないことを伝える", async ({ page, request }) => {
  await attachDevice(page);
  await page.goto("/account/account/passkeys");
  await register(page).click();
  await expect(list(page)).toHaveCount(1);
  await setDummy(request, { passkey_domain: "new.example" });
  await page.reload();
  await expect(list(page)).toContainText("localhost で登録したので、今のアドレスでは使えません。");
});

test("パスワードを変えたら、知らないパスキーがないかを確かめるよう伝える", async ({ page }) => {
  await attachDevice(page);
  await page.goto("/account/account/passkeys");
  await register(page).click();
  await expect(list(page)).toHaveCount(1);
  await page.goto("/account/account/password");
  await page.getByLabel("今のパスワード").fill("dummy long password");
  await page.getByLabel(/^新しいパスワード/).fill("quiet river morning");
  await page.getByLabel("もう一度入力（新しいパスワード）").fill("quiet river morning");
  await page.getByRole("button", { name: "パスワードを変える" }).click();
  await expect(page.getByRole("status")).toContainText("知らないものがないか");
});
