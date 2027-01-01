import * as account from "../../src/contract/account.ts";
import * as ai from "../../src/contract/ai.ts";
import * as notification from "../../src/contract/notification.ts";
import * as passkey from "../../src/contract/passkey.ts";
import type { Routes } from "./operation.ts";

/** ログイン、アカウント、サーバーの状態の API。 */
export const accounts: Routes = {
  "/api/v1/setup": {
    post: { summary: "最初の管理者を作る", input: account.setupInputSchema, output: null },
  },
  "/api/v1/session": {
    get: { summary: "ログインの状態を返す", output: account.sessionSchema },
    post: { summary: "ログインする", input: account.loginInputSchema, output: null },
    delete: { summary: "ログアウトする", output: null },
  },
  "/api/v1/session/passkey": {
    post: { summary: "パスキーでログインする", input: passkey.passkeySignatureSchema, output: null },
  },
  "/api/v1/session/passkey/options": {
    post: { summary: "パスキーでログインするときの条件を返す", output: passkey.passkeyRequestSchema },
  },
  "/api/v1/session/notice": {
    delete: { summary: "管理者による変更の知らせを確認済みにする", output: null },
  },
  "/api/v1/session/verification": {
    put: { summary: "本人確認をやり直す", input: account.verificationInputSchema, output: null },
  },
  "/api/v1/session/verification/options": {
    post: { summary: "パスキーで本人確認をするときの条件を返す", output: passkey.passkeyRequestSchema },
  },
  "/api/v1/account": {
    delete: { summary: "自分のアカウントを削除する", output: null },
  },
  "/api/v1/account/password": {
    put: { summary: "自分のパスワードを変える", input: account.changePasswordInputSchema, output: null },
  },
  "/api/v1/account/display": {
    put: { summary: "画面のテーマ、明るさ、設定の見せ方を変える", input: account.displaySchema, output: null },
  },
  "/api/v1/account/locale": {
    put: { summary: "画面の言語を変える", input: account.localeSchema, output: null },
  },
  "/api/v1/account/time-zone": {
    put: { summary: "タイムゾーンと、その決め方を変える", input: account.timeZoneInputSchema, output: null },
  },
  "/api/v1/account/close-doses": {
    put: { summary: "移った後に近すぎる回を確かめるかを変える", input: account.closeDosesSettingsSchema, output: null },
  },
  "/api/v1/account/holder": {
    put: { summary: "手帳の持ち主の氏名を覚えるか、忘れる", input: account.holderSchema, output: null },
  },
  "/api/v1/account/stock": {
    put: { summary: "残量の管理のしかたを変える", input: account.stockSettingsSchema, output: null },
  },
  "/api/v1/account/today": {
    put: { summary: "「今日」の画面の見せ方を変える", input: account.todaySettingsSchema, output: null },
  },
  "/api/v1/account/ai": {
    get: { summary: "用法の AI 自動判別の設定を返す", output: ai.aiSettingsSchema },
    put: { summary: "用法の AI 自動判別を ON か OFF にする", input: ai.aiSwitchSchema, output: null },
  },
  "/api/v1/account/ai/connection": {
    put: { summary: "AI の接続先を保存する", input: ai.aiConnectionInputSchema, output: null },
    delete: { summary: "AI の接続先と API キーを消す", output: null },
  },
  "/api/v1/account/ai/check": {
    post: { summary: "AI の接続先を確かめる", input: ai.aiCheckInputSchema, output: ai.aiCheckSchema },
  },
  "/api/v1/account/ai/models": {
    post: { summary: "使える AI のモデルを調べる", input: ai.aiModelsInputSchema, output: ai.aiModelsSchema },
  },
  "/api/v1/account/notifications": {
    get: { summary: "通知の設定を返す", output: notification.notificationSettingsSchema },
    put: { summary: "通知の設定を変える", input: notification.notificationInputSchema, output: null },
  },
  "/api/v1/account/notifications/smtp": {
    put: { summary: "送信に使うメールサーバーを保存する", input: notification.smtpInputSchema, output: null },
    delete: { summary: "メールサーバーとパスワードを消す", output: null },
  },
  "/api/v1/account/notifications/test": {
    post: { summary: "自分のアドレスにテストメールを送る", output: notification.notificationSettingsSchema },
  },
  "/api/v1/account/totp": {
    post: { summary: "TOTP の登録を始める", output: account.totpSetupSchema },
    put: {
      summary: "TOTP を有効にし、予備コードを返す",
      input: account.totpConfirmationSchema,
      output: account.issuedCodesSchema,
    },
    delete: { summary: "TOTP をやめる", output: null },
  },
  "/api/v1/account/backup-codes": {
    post: { summary: "予備コードを作り直す", output: account.issuedCodesSchema },
  },
  "/api/v1/account/recovery-code": {
    post: { summary: "復旧コードを作る", output: account.issuedCodesSchema },
  },
  "/api/v1/account/passkeys": {
    get: { summary: "登録したパスキーを返す", output: passkey.passkeyListSchema },
    post: { summary: "ブラウザが作ったパスキーを登録する", input: passkey.newPasskeySchema, output: null },
  },
  "/api/v1/account/passkeys/options": {
    post: { summary: "パスキーを作るときの条件を返す", output: passkey.passkeyCreationSchema },
  },
  "/api/v1/account/passkeys/{id}": {
    put: { summary: "パスキーの名前を変える", input: passkey.passkeyNameSchema, output: null },
    delete: { summary: "パスキーを消す", output: null },
  },
  "/api/v1/account/devices": {
    get: { summary: "ログイン中の端末を返す", output: account.deviceListSchema },
    delete: { summary: "ほかの端末をログアウトさせる", output: null },
  },
  "/api/v1/account/devices/{id}": {
    delete: { summary: "端末を 1 台ログアウトさせる", output: null },
  },
  "/api/v1/account/history": {
    get: { summary: "操作の履歴を返す", output: account.historySchema },
  },
  "/api/v1/server-status": {
    get: { summary: "証明書の状態を返す", output: account.serverStatusSchema },
  },
  "/api/v1/users": {
    get: { summary: "アカウントの一覧を返す", output: account.managedUserListSchema },
    post: { summary: "アカウントを作る", input: account.createUserInputSchema, output: null },
  },
  "/api/v1/users/{id}": {
    patch: { summary: "アカウントを変える", input: account.updateUserInputSchema, output: null },
    delete: { summary: "アカウントを削除する", output: null },
  },
};
