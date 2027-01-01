import createNextIntlPlugin from "next-intl/plugin";

/**
 * 画面のテスト用ビルドで使う、ダミーバックエンドの URL。
 * rewrites はビルド時に固定されるので、実行時に設定しても本番のビルドには効かない。
 */
const e2eBackend = process.env.MEDOTEH_E2E_BACKEND;

/**
 * Next.js の設定。
 * 本番のイメージには TypeScript を入れないため、.ts ではなく .mjs で書く。
 * @type {import("next").NextConfig}
 */
const nextConfig = {
  poweredByHeader: false,
  // 画像の変換は使わず、変換する道具（sharp）も配らない（ADR-0006）。/_next/image は 404 になる。
  images: { unoptimized: true },
  /** すべての応答に付ける、内容によらないヘッダー（S-03）。画面の CSP は src/proxy.ts で付ける。 */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=(), usb=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      {
        // 書体は大きいので、画面を開くたびに確かめに来させない。名前が同じなら、中身もほぼ変わらない。
        source: "/fonts/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800" }],
      },
      {
        // 版が変わると URL も変わる（src/features/codes/read-image.ts）。
        source: "/zxing/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800" }],
      },
      {
        // API の応答を画面として開かれても、何も動かないようにする。
        source: "/api/:path*",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }],
      },
    ];
  },
  // テスト用のビルドが本番用のビルドを上書きしないように、置き場所を分ける。
  distDir: e2eBackend ? ".next-e2e" : ".next",
  ...(e2eBackend && {
    async rewrites() {
      return {
        // 本物の Route Handler より先に評価させるため、beforeFiles に置く。
        beforeFiles: [{ source: "/api/v1/:path*", destination: `${e2eBackend}/api/v1/:path*` }],
        afterFiles: [],
        fallback: [],
      };
    },
  }),
};

export default createNextIntlPlugin("./src/i18n/request.ts")(nextConfig);
