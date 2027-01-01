import type { Page } from "@playwright/test";
import { ACTIVE_NOTIFICATIONS, expect, receiveHandbook, setDummy, test } from "./dummy.ts";

const API = "http://127.0.0.1:3101/api/v1";
const main = (page: Page) => page.getByRole("main");
const mail = (id: number, changes: Record<string, unknown> = {}) => ({
  id,
  sharedAt: `2026-04-0${id}T03:00:00.000Z`,
  allowed: true,
  named: false,
  enabled: false,
  ...changes,
});

test("持ち主が、予定を見せる共有でだけ、薬の知らせを許可できる", async ({ page, request }) => {
  await page.goto("/account/shares");
  await page.getByRole("button", { name: "共有を足す" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("相手のログイン名").fill("hanako");
  const allowed = dialog.getByLabel("薬の時刻と残量のメール");
  await expect(allowed).toBeDisabled();
  await expect(allowed).toHaveValue("none");
  const schedule = dialog.getByRole("group", { name: "服薬の予定と記録", exact: true });
  await schedule.getByRole("radio", { name: "見せる", exact: true }).check();
  await allowed.selectOption({ label: "薬の名前も許可する" });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(main(page)).toContainText("薬の時刻と残量のメール: 薬の名前も許可する");
  const read = async () => (await (await request.get(`${API}/shares`)).json()).shares;
  expect(await read()).toMatchObject([{ mail: "with_names" }]);

  // 予定を見せるのをやめると、知らせの許可も一緒に外れる。
  await page.getByRole("button", { name: "hanako への共有を直す" }).click();
  await expect(allowed).toHaveValue("with_names");
  await schedule.getByRole("radio", { name: "見せない", exact: true }).check();
  await expect(allowed).toBeDisabled();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(main(page)).not.toContainText("薬の時刻と残量のメール");
  expect(await read()).toMatchObject([{ mail: "none" }]);
});

test("受けた人が、許可された共有の知らせだけを ON にできる", async ({ page, request }) => {
  await receiveHandbook(request, ["schedule"], {
    name: "母",
    timeZone: "Asia/Tokyo",
    mails: [mail(1, { named: true }), mail(2, { allowed: false })],
  });
  await page.goto("/account/handbooks");
  const first = page.getByRole("switch", { name: /母 の薬の知らせをメールで受け取る（1 つ目/ });
  const second = page.getByRole("switch", { name: /母 の薬の知らせをメールで受け取る（2 つ目/ });
  await expect(second).toBeDisabled();
  await expect(main(page)).toContainText("持ち主が許可していないので、ON にできません。");
  await expect(main(page)).not.toContainText("メールの設定が済んでいない");
  await first.click();
  await expect(first).toBeChecked();
  // 自分のメールの設定がなければ、ON にしただけでは届かない。
  await expect(main(page)).toContainText("メールの設定が済んでいない");
  await expect(main(page).getByRole("link", { name: "「通知」を開く" })).toHaveAttribute(
    "href",
    /notifications$|account$/,
  );

  await setDummy(request, { notifications: ACTIVE_NOTIFICATIONS });
  await page.reload();
  await expect(first).toBeChecked();
  await expect(main(page)).not.toContainText("メールの設定が済んでいない");
});

test("止まった知らせは、確かめるまで「今日」と「記録」と「受けた共有」に出す", async ({ page, request }) => {
  const stopOf = (id: number, name: string) => ({ id, name, stoppedAt: "2026-04-01T03:00:00.000Z" });
  await setDummy(request, { mail_stops: [stopOf(1, "母"), stopOf(2, "父")] });
  const notice = page.getByRole("region", { name: "薬の知らせが止まりました" });
  for (const path of ["/prescriptions", "/account/handbooks", "/"]) {
    await page.goto(path);
    await expect(notice).toContainText("母 の手帳");
    await expect(notice).toContainText("父 の手帳");
  }
  await notice.getByRole("button", { name: "母 の知らせが止まったことを確認しました" }).click();
  await expect(notice).not.toContainText("母");
  await notice.getByRole("button", { name: /確認しました/ }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(main(page)).toBeVisible();
  await expect(notice).toHaveCount(0);
});
