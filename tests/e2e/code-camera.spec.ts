import type { Page } from "@playwright/test";
import { jahisBytes, qrImage } from "../../scripts/preview/qr-image.ts";
import { codeRecord, expect, receivedCodes, setDummy, test } from "./dummy.ts";

const LINES = [
  "JAHISTC08,1",
  "1,見本 太郎,1,19800101,,,,,,,",
  "5,20260401,1",
  "201,1,ﾐﾎﾝ錠５ｍｇ,3,錠,1,,1,,,",
  "301,1,【分３ 毎食後服用】,7,日分,1,1,,1",
];

/** 3 枚に分かれた QR の、`number` 番目の中身。 */
const part = (number: number) => jahisBytes([LINES[0]!, LINES[number]!, `911,1,3,${number}`]);

interface FakeCamera {
  /** カメラの前に画像を置く。`null` なら何も置かない。 */
  show: (image: number[] | null) => Promise<void>;
  tracks: MediaStreamTrack[];
}
type FakeWindow = typeof globalThis & { fakeCamera: FakeCamera };

/** カメラの映像を、テストが決めた絵に置き換える。 */
async function fakeCamera(page: Page) {
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext("2d")!;
    let picture: ImageBitmap | null = null;
    // 動かない絵ではコマが送られないので、描き続ける。
    setInterval(() => {
      context.fillStyle = "gray";
      context.fillRect(0, 0, canvas.width, canvas.height);
      if (picture) context.drawImage(picture, 200, 50);
    }, 50);
    const camera: FakeCamera = {
      show: async (image) => {
        picture = image && (await createImageBitmap(new Blob([Uint8Array.from(image)])));
      },
      tracks: [],
    };
    (globalThis as FakeWindow).fakeCamera = camera;
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = canvas.captureStream(20);
      camera.tracks.push(...stream.getTracks());
      return stream;
    };
  });
  return {
    show: (content: readonly number[] | string | null) =>
      page.evaluate(
        (image) => (globalThis as FakeWindow).fakeCamera.show(image),
        content === null ? null : [...qrImage([content], 5)],
      ),
    /** 開いたカメラのうち、まだ止めていない数。 */
    running: () =>
      page.evaluate(
        () => (globalThis as FakeWindow).fakeCamera.tracks.filter(({ readyState }) => readyState === "live").length,
      ),
  };
}

test("カメラに映った QR を続けて読み、揃ったら止める", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()] });
  const camera = await fakeCamera(page);
  let sent = 0;
  page.on("request", (one) => {
    if (one.url().endsWith("/code-readings")) sent += 1;
  });
  await page.goto("/prescriptions/import");
  const alert = page.getByRole("main").getByRole("alert");
  await page.getByRole("button", { name: "カメラで読む" }).click();
  await expect(page.getByText("QR を枠いっぱいに映してください")).toBeVisible();

  // お薬手帳ではない QR が映っても、知らせるだけで読み続ける。
  await camera.show("https://example.com/");
  await expect(alert).toHaveText(/お薬手帳の QR が見つかりませんでした/);
  await camera.show(null);
  // 映っている間に読み直して、知らせが消えることも、同じものを送り続けることもない。
  await page.waitForTimeout(500);
  await expect(alert).toBeVisible();
  expect(sent).toBe(1);

  await camera.show(part(2));
  await expect(page.getByText("残り: 1、3 枚目")).toBeVisible();
  await expect(alert).toHaveCount(0);
  await camera.show(jahisBytes(LINES));
  await expect(alert).toHaveText(/別の QR が混ざっています/);
  await camera.show(part(3));
  await expect(page.getByText("残り: 1 枚目")).toBeVisible();
  await page.waitForTimeout(500);
  expect(sent).toBe(4);
  expect(await camera.running()).toBe(1);

  await camera.show(part(1));
  await expect(page.getByRole("heading", { name: "1 件の記録が見つかりました" })).toBeVisible();
  expect(await receivedCodes(request)).toHaveLength(3);
  await expect(page.getByLabel("カメラの映像")).toBeHidden();
  await expect.poll(camera.running).toBe(0);

  // 次の QR を読むときは、前の結果を残さない。
  await camera.show(null);
  await page.getByRole("button", { name: "カメラで読む" }).click();
  await expect(page.getByRole("heading", { name: "1 件の記録が見つかりました" })).toHaveCount(0);
  await camera.show(jahisBytes(LINES));
  await expect(page.getByRole("heading", { name: "1 件の記録が見つかりました" })).toBeVisible();
});

test("カメラをやめても、読んだ分は残る", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()] });
  const camera = await fakeCamera(page);
  await page.goto("/prescriptions/import");
  const start = page.getByRole("button", { name: "カメラで読む" });
  await camera.show(part(1));
  await start.click();
  await expect(page.getByText("3 枚中 1 枚を読みました")).toBeVisible();
  await page.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByLabel("カメラの映像")).toBeHidden();
  expect(await camera.running()).toBe(0);
  await expect(page.getByText("3 枚中 1 枚を読みました")).toBeVisible();

  // 続きは、画像でも、もう一度カメラでも読める。
  await page
    .getByLabel("残りの画像を選ぶ")
    .setInputFiles({ name: "qr.png", mimeType: "image/png", buffer: qrImage([part(2)]) });
  await expect(page.getByText("3 枚中 2 枚を読みました")).toBeVisible();
  await start.click();
  // 映したままやり直しても、もう一度読む。
  await page.getByRole("button", { name: "最初からやり直す" }).click();
  await expect(page.getByText("3 枚中 1 枚を読みました")).toBeVisible();

  // 別のアプリに切り替えたとき。
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(start).toBeVisible();
  expect(await camera.running()).toBe(0);

  // 画面を離れたとき。
  await start.click();
  await expect.poll(camera.running).toBe(1);
  await page.getByRole("link", { name: "手で入力する" }).click();
  await expect(page).toHaveURL(/\/prescriptions\/new$/);
  await expect.poll(camera.running).toBe(0);
});

test("カメラを使えなければ、画像を選んでもらう", async ({ page, request }) => {
  await setDummy(request, { code_records: [codeRecord()] });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("", "NotAllowedError"));
  });
  await page.goto("/prescriptions/import");
  await page.getByRole("button", { name: "カメラで読む" }).click();
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toHaveText(/カメラを開けませんでした（NotAllowedError）.*「画像を選ぶ」からも読み取れます/);
  await expect(page.getByLabel("画像を選ぶ")).toBeEnabled();
});

test("許可を待つ間にやめたら、後から許可されてもカメラを開かない", async ({ page }) => {
  await fakeCamera(page);
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return open(constraints);
    };
  });
  await page.goto("/prescriptions/import");
  await page.getByRole("button", { name: "カメラで読む" }).click();
  await expect(page.getByText("カメラを開いています")).toBeVisible();
  await page.getByRole("button", { name: "やめる" }).click();
  const states = () =>
    page.evaluate(() => (globalThis as FakeWindow).fakeCamera.tracks.map(({ readyState }) => readyState));
  await expect.poll(states).toEqual(["ended"]);
  await expect(page.getByRole("button", { name: "カメラで読む" })).toBeVisible();
});

test("読んでいる間に、カメラを切り替える", async ({ page }) => {
  await page.goto("/prescriptions/import");
  await page.getByRole("button", { name: "カメラで読む" }).click();
  const select = page.getByLabel("使うカメラ");
  const video = page.getByLabel("カメラの映像");
  const usedId = () =>
    video.evaluate(
      (one: HTMLVideoElement) => (one.srcObject as MediaStream).getVideoTracks()[0]?.getSettings().deviceId,
    );
  await expect(select).toBeVisible();
  const first = await usedId();
  const ids = await select
    .locator("option:not([disabled])")
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  await select.selectOption(ids.find((id) => id !== first)!);
  await expect.poll(usedId).not.toBe(first);
  await expect(page.getByText("QR を枠いっぱいに映してください")).toBeVisible();
});
