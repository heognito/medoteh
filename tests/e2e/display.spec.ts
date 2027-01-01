import type { Page } from "@playwright/test";
import { THEMES } from "../../src/domain/display.ts";
import { expect, setDummy, SINGLE_ACCOUNT, slowReload, test } from "./dummy.ts";

/** 文字の色と、その地の色の組。どのテーマでも読めなければならない。 */
const TEXT_PAIRS = [
  ["ink", "ground"],
  ["ink", "field"],
  ["ink", "bar"],
  ["sub", "ground"],
  ["sub", "bar"],
  ["primary", "bar"],
  ["danger", "ground"],
  ["on-primary", "primary"],
  ["on-morning", "morning"],
  ["on-evening", "evening"],
  ["on-extra", "extra"],
  ["on-notice", "notice"],
] as const;

/** アプリのアイコンの色の組と、足りていなければならない対比。文字ではなく大きな形なので、図の基準（3:1）で足りる。 */
const ICON_PAIRS = [
  ["icon-letter", "icon-left"],
  ["icon-letter", "icon-right"],
  ["icon-left", "icon-ground"],
  ["icon-right", "icon-ground"],
] as const;

/** 画面の地の色。 */
const groundOf = (page: Page) => page.locator("html").evaluate((html) => getComputedStyle(html).backgroundColor);

test("テーマと明るさを選ぶと、すぐに変わって残る", async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/account/display");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "asayake");
  await expect.poll(() => groundOf(page)).toBe("rgb(255, 255, 255)");
  // 端末の設定に合わせている間は、端末を暗くすると画面も暗くなる。
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => groundOf(page)).toBe("rgb(19, 22, 44)");

  await page.getByText("ひだまり").click();
  await expect(html).toHaveAttribute("data-theme", "hidamari");
  await page.getByText("明るい", { exact: true }).click();
  await expect.poll(() => groundOf(page)).toBe("rgb(253, 240, 225)");
  await expect(page.getByRole("radio", { name: "ひだまり" })).toBeChecked();
  // 書体は自分のサーバーから届き、見出しと本文の両方で使える。
  await expect
    .poll(() =>
      page.evaluate(() => [...document.fonts].filter(({ status }) => status === "loaded").map((f) => f.family)),
    )
    .toEqual(expect.arrayContaining([expect.stringContaining("Kaisei Decol"), expect.stringContaining("Zen Kaku")]));

  // ログアウトした後も、この端末では同じ見た目のままにする。最初の描画から変えるので、スクリプトを待たない。
  await setDummy(request, { session: "anonymous" });
  const response = await page.reload();
  // ログインの画面の、名前の前のアイコンも、テーマの色になる（R-53g）。
  await expect(page.locator("header svg rect")).toHaveCSS("fill", "rgb(251, 199, 102)");
  expect(await response!.text()).toMatch(/<html[^>]*data-appearance="light"[^>]*data-theme="hidamari"/);
});

test("待たずに続けて選んでも、前に選んだものが残る", async ({ page }) => {
  await page.goto("/account/display");
  await expect(page.getByRole("radio", { name: "あさやけ" })).toBeChecked();
  await slowReload(page, "/session");
  await page.getByText("ひだまり").click();
  await page.getByText("暗い", { exact: true }).click();
  await page.getByText("すべて並べる").click();
  await expect(page.getByRole("radio", { name: "すべて並べる" })).toBeChecked();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "hidamari");
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  await expect(page.getByRole("radio", { name: "すべて並べる" })).toBeChecked();
});

test("見せ方を変えて画面が移った直後に選んでも、見せ方が残る", async ({ page, request }) => {
  await setDummy(request, { display: SINGLE_ACCOUNT });
  await page.goto("/account");
  await expect(page.getByRole("radio", { name: "すべて並べる" })).toBeChecked();
  await slowReload(page, "/session");
  await page.getByText("分類から選ぶ").click();
  await expect(page).toHaveURL("/account/display");
  await page.getByText("ひだまり").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "hidamari");
  await expect(page.getByRole("radio", { name: "分類から選ぶ" })).toBeChecked();
});

test("書き換えられた Cookie の値を、画面に使わない", async ({ context, baseURL, request, page }) => {
  await setDummy(request, { session: "anonymous" });
  await context.addCookies([{ name: "medoteh_display", value: "evil.dark", url: baseURL! }]);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "asayake");
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "system");
});

test("アカウントの見た目を、別の端末でも使う", async ({ page, request }) => {
  await setDummy(request, { display: { theme: "kompeito", appearance: "dark", accountLayout: "grouped" } });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "kompeito");
  await expect.poll(() => groundOf(page)).toBe("rgb(44, 24, 48)");
});

test("どのテーマでも、文字とアイコンの色の対比が足りる", async ({ page }) => {
  await page.goto("/");
  const ratios = await page.evaluate(
    ({ themes, pairs }) => {
      const probe = document.body.appendChild(document.createElement("span"));
      /** 変数の色の明るさ（WCAG の相対輝度）。 */
      const luminance = (name: string) => {
        probe.style.color = `var(--${name})`;
        const [r, g, b] = getComputedStyle(probe)
          .color.match(/[\d.]+/g)!
          .map((value) => {
            const channel = Number(value) / 255;
            return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      return themes.flatMap((theme) =>
        ["light", "dark"].flatMap((appearance) => {
          Object.assign(document.documentElement.dataset, { theme, appearance });
          return pairs.map(([text, ground]) => {
            const [dark, light] = [luminance(text), luminance(ground)].sort((a, b) => a - b);
            return { name: `${theme} ${appearance} ${text}/${ground}`, ratio: (light! + 0.05) / (dark! + 0.05) };
          });
        }),
      );
    },
    { themes: THEMES, pairs: [...TEXT_PAIRS, ...ICON_PAIRS] },
  );
  // 変数の名前を間違えると、どの組も同じ色になって比が 1 になる。
  expect(ratios).toHaveLength(THEMES.length * 2 * (TEXT_PAIRS.length + ICON_PAIRS.length));
  expect(ratios.filter(({ name, ratio }) => ratio < (name.includes("icon-") ? 3 : 4.5))).toEqual([]);
});
