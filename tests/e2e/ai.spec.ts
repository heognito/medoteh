import { ACTIVE_AI, expect, receivedAi, setDummy, test } from "./dummy.ts";

test("Ollama の接続先を保存すると、すぐに確かめる。http には警告を出す", async ({ page, request }) => {
  await page.goto("/account/experimental");
  await page.getByRole("link", { name: "用法の AI 自動判別" }).click();
  await expect(page.getByText("接続先がまだありません")).toBeVisible();
  await expect(page.getByRole("switch", { name: "用法の AI 自動判別" })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "接続をもう一度確かめる" })).toHaveCount(0);

  await page.getByRole("radio", { name: "Ollama" }).check();
  const url = page.getByLabel("接続先の URL");
  await url.fill("https://ai.example");
  await expect(page.getByRole("note")).toHaveCount(0);
  await url.fill("http://192.168.1.20:11434");
  await expect(page.getByRole("note")).toContainText("暗号化されません");
  await expect(page.getByLabel("API キー", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "使えるモデルを調べる" }).click();
  await expect(page.getByText("2 個のモデルが見つかりました")).toBeVisible();
  await expect(page.locator("datalist option")).toHaveCount(2);
  await page.getByLabel("モデル", { exact: true }).fill("sample-small");
  await page.getByRole("button", { name: "保存して確かめる" }).click();
  await expect(page.getByText("接続できました")).toBeVisible();
  expect(await receivedAi(request)).toEqual({
    service: "ollama",
    baseUrl: "http://192.168.1.20:11434",
    model: "sample-small",
    organization: null,
    project: null,
    timeoutSeconds: 60,
    apiKey: null,
  });
});

test("OpenAI の API キーは見せず、接続先を変えたときだけ入れ直してもらう", async ({ page, request }) => {
  await page.goto("/account/ai");
  const key = page.getByLabel("API キー", { exact: true });
  await expect(page.getByLabel("接続先の URL")).toHaveValue("https://api.openai.com/v1");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("sk-test");
  await page.getByLabel("モデル", { exact: true }).fill("sample-large");
  await page.getByRole("button", { name: "保存して確かめる" }).click();
  await expect(page.getByText("接続できました")).toBeVisible();
  expect(await receivedAi(request)).toMatchObject({ service: "openai", apiKey: "sk-test" });

  await expect(key).toHaveValue("");
  await expect(key).toHaveAttribute("placeholder", /登録済み/);
  await page.getByLabel("モデル", { exact: true }).fill("sample-small");
  await page.getByRole("button", { name: "保存して確かめる" }).click();
  await expect.poll(async () => (await receivedAi(request)).model).toBe("sample-small");
  expect(await receivedAi(request)).not.toHaveProperty("apiKey");

  await expect(key).not.toHaveAttribute("required");
  await page.getByLabel("接続先の URL").fill("https://other.example/v1");
  await expect(key).toHaveAttribute("required");
});

test("落ちた理由を見せ、アイコンのボタンで確かめ直す", async ({ page, request }) => {
  await setDummy(request, { ai: { ...ACTIVE_AI, check: null }, ai_failure: "unauthorized" });
  await page.goto("/account/ai");
  await expect(page.getByText("接続をまだ確かめていません")).toBeVisible();
  const again = page.getByRole("button", { name: "接続をもう一度確かめる" });
  await again.click();
  await expect(page.getByText("認証に失敗しました")).toBeVisible();
  await setDummy(request, { ai_failure: null });
  await again.click();
  await expect(page.getByText("接続できました")).toBeVisible();
});

test("ON にするには本人確認が要り、接続先を消せる", async ({ page, request }) => {
  await setDummy(request, { ai: { ...ACTIVE_AI, enabled: false }, verified: false });
  await page.goto("/account/ai");
  const toggle = page.getByRole("switch", { name: "用法の AI 自動判別" });
  await toggle.click();
  const dialog = page.getByRole("dialog", { name: "本人確認" });
  await dialog.getByLabel("パスワード").fill("dummy long password");
  await dialog.getByRole("button", { name: "確認する" }).click();
  await expect(toggle).toBeChecked();

  await page.getByRole("button", { name: "接続先と API キーを消す" }).click();
  await expect(page.getByText("接続先がまだありません")).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByLabel("モデル", { exact: true })).toHaveValue("");
});

test("ブラウザが送る設定では、サーバーの作った要求をそのまま送り、応答を渡す", async ({ page, request }) => {
  await setDummy(request, { ai: { ...ACTIVE_AI, access: "browser", check: null } });
  await page.goto("/account/ai");
  await expect(page.getByText("お使いのブラウザが、AI と直接やり取りします")).toBeVisible();
  const sent = page.waitForRequest("**/api/v1/health");
  const answered = page.waitForRequest((item) => item.postDataJSON()?.relayed?.version === "1");
  await page.getByRole("button", { name: "接続をもう一度確かめる" }).click();
  const relayed = await sent;
  expect(relayed.headers()["x-sample"]).toBe("1");
  expect((await relayed.allHeaders())["cookie"]).toBeUndefined();
  expect((await answered).postDataJSON().relayed.reply).toEqual({ status: 200, body: '{"status":"ok"}' });
  await expect(page.getByText("接続できました")).toBeVisible();

  // つなげないときも、理由を見せる。
  await page.route("**/api/v1/health", (route) => route.abort());
  await page.getByRole("button", { name: "接続をもう一度確かめる" }).click();
  await expect(page.getByText("ブラウザから接続先につながりません")).toBeVisible();
});
