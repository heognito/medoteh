import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * 指定した層の import を禁止するルールを作る。
 * @param {string[]} layers 禁止する `src/` 直下のフォルダー名
 * @param {string} message 違反したときに出す説明
 */
const forbidLayers = (layers, message) => ({
  "no-restricted-imports": [
    "error",
    // 相対パスだけを調べる。`next-intl/server` のようなパッケージは対象にしない。
    { patterns: [{ regex: `^\\.{1,2}/(.*/)?(${layers.join("|")})(/|$)`, message }] },
  ],
});

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // 画面は HTTP API だけを使う（ADR-0001）。API の入口である src/app/api は対象外。
    files: ["src/app/**/*.{ts,tsx}", "src/features/**/*.{ts,tsx}"],
    ignores: ["src/app/api/**"],
    rules: forbidLayers(["server"], "画面から src/server を import しない（ADR-0001）。/api/v1 を使う。"),
  },
  {
    // 計算と QR の規格は、ほかの層に依存させない（全体構成「フォルダー」）。
    files: ["src/domain/**/*.ts"],
    rules: forbidLayers(["app", "features", "server", "codecs"], "domain はほかの層に依存しない。"),
  },
  {
    files: ["src/codecs/**/*.ts"],
    rules: forbidLayers(["app", "features", "server", "domain"], "codecs はほかの層に依存しない。"),
  },
  globalIgnores([
    ".next/**",
    ".next-e2e/**",
    "next-env.d.ts",
    "tests/python/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);
