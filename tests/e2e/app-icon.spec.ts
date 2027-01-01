import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { drawIcons } from "../../scripts/draw-icons.ts";
import { THEMES } from "../../src/domain/display.ts";
import { expect, setDummy, test } from "./dummy.ts";

/** タブとホーム画面のアイコンとして、ブラウザに伝えている場所。 */
const iconsOf = (page: Page) =>
  page
    .locator('head link:is([rel="icon"], [rel="apple-touch-icon"], [rel="manifest"])')
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));

test("タブとホーム画面のアイコンを、テーマと明るさに合わせる", async ({ page, request }) => {
  await page.goto("/account/display");
  await expect
    .poll(() => iconsOf(page))
    .toEqual([
      "/icons/asayake-tab-light.png",
      "/icons/asayake-tab-dark.png",
      "/icons/asayake-apple.png",
      "/icons/asayake.webmanifest",
    ]);
  // 選び直すと、読み込み直さなくても替わる。
  await page.getByText("ひだまり").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "hidamari");
  await page.getByText("暗い", { exact: true }).click();
  const chosen = [
    "/icons/hidamari-tab-dark.png",
    "/icons/hidamari-tab-dark.png",
    "/icons/hidamari-apple.png",
    "/icons/hidamari.webmanifest",
  ];
  await expect.poll(() => iconsOf(page)).toEqual(chosen);
  // ログアウトした後の、最初の描画でも同じにする。
  await setDummy(request, { session: "anonymous" });
  await page.reload();
  await expect.poll(() => iconsOf(page)).toEqual(chosen);
});

test("アイコンのファイルが、どのテーマでもそろっている", async ({ request }) => {
  for (const theme of THEMES) {
    const response = await request.get(`/icons/${theme}.webmanifest`);
    expect(response.headers()["content-type"]).toContain("application/manifest+json");
    const manifest = (await response.json()) as { display: string; icons: { src: string }[] };
    // ホーム画面から開いても、ふつうのブラウザで開く。
    expect(manifest.display).toBe("browser");
    const files = [`${theme}-tab-light.png`, `${theme}-tab-dark.png`, `${theme}-apple.png`];
    for (const file of [...files, ...manifest.icons.map(({ src }) => src)]) {
      const image = await request.get(`/icons/${file}`);
      expect(image.status(), file).toBe(200);
      expect(image.headers()["content-type"]).toBe("image/png");
    }
  }
});

test("アイコンの画像が、今の形と色から作ったものと同じである", async ({ browser }) => {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const drawn = await drawIcons(page);
  for (const [name, image] of drawn) {
    const saved = readFileSync(`public/icons/${name}`);
    // 縁のぼかし方はブラウザの版で変わるので、はっきり違う画素だけを数える。
    const different = await page.evaluate(
      async (sources) => {
        const [first, second] = await Promise.all(
          sources.map(async (source) => {
            const image = new Image();
            image.src = `data:image/png;base64,${source}`;
            await image.decode();
            const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height).data;
          }),
        );
        if (first!.length !== second!.length) return Infinity;
        return first!.filter((value, index) => Math.abs(value - second![index]!) > 24).length / first!.length;
      },
      [image, saved].map((bytes) => bytes.toString("base64")),
    );
    expect(different, `${name} が古い。npm run icons で作り直す`).toBeLessThan(0.005);
  }
  await page.close();
});
