import { defineConfig, devices } from "@playwright/test";

const APP_PORT = 3100;
const DUMMY_PORT = 3101;
const dummyUrl = `http://127.0.0.1:${DUMMY_PORT}`;

/** 画面のテストの設定。本物の API ではなく、Python のダミーバックエンドにつなぐ。 */
export default defineConfig({
  testDir: "./tests/e2e",
  // ダミーの状態はすべてのテストで共有するので、同時に動かさない。
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    // 実行するコンピューターの設定で、結果が変わらないようにする。
    timezoneId: "Asia/Tokyo",
    permissions: ["camera"],
    // たまにしか起きない失敗も後から調べられるように、通信と画面の記録を残す。
    trace: "retain-on-failure",
    launchOptions: { args: ["--use-fake-device-for-media-stream=device-count=2", "--use-fake-ui-for-media-stream"] },
  },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"] } },
    { name: "pc", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: [
    {
      command: `uv run --project tests/python uvicorn dummy_backend.main:app --app-dir tests/python --port ${DUMMY_PORT}`,
      url: `${dummyUrl}/api/v1/health`,
    },
    {
      // server.ts は DB を用意するので使わない。画面だけを next start で動かす。
      command: `npm run build && npx next start -p ${APP_PORT}`,
      env: { MEDOTEH_E2E_BACKEND: dummyUrl },
      url: `http://localhost:${APP_PORT}`,
      timeout: 180_000,
    },
  ],
});
