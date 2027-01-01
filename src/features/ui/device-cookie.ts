const YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * 設定を端末の Cookie に残す。サーバーが、利用者が分かる前の画面と最初の描画に使う。
 * @param value 決まった値だけを渡す。区切りの文字を含む入力を渡さない
 */
export function rememberOnDevice(name: string, value: string): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${value}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax${secure}`;
}
