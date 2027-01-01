import { NextResponse, type NextRequest } from "next/server";
import { loadConfig } from "./server/config.ts";

/**
 * 画面の応答に CSP を付ける（S-03）。
 *
 * 要求ごとに新しい nonce を作り、それを持つスクリプトだけを動かす。Next.js は、要求のヘッダーにある CSP から
 * nonce を読み、自分のスクリプトに付ける。そのため、画面は毎回サーバーで描画する必要がある。
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  // 開発中だけは、React と再読み込みの仕組みが eval とインラインの style を使う。
  const development = process.env.NODE_ENV === "development";
  // 接続先は利用者ごとに違い、画面を移っても CSP は変わらないので、ブラウザが AI に送る設定ではすべてを許す（ADR-0011）。
  const connect = loadConfig().aiAccess === "browser" ? "'self' http: https:" : "'self'";
  const policy = [
    "default-src 'none'",
    // QR を読む WebAssembly だけを許す。文字列をスクリプトとして動かす eval は、許さないままになる。
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${development ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${development ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    `connect-src ${connect}`,
    "img-src 'self'",
    "font-src 'self'",
    "media-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

/** API には、画面とは別の固定の CSP を next.config.mjs で付ける。静的なファイルには要らない。 */
export const config = { matcher: "/((?!api/|_next/static/|fonts/|icons/|zxing/).*)" };
