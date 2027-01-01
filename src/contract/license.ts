import { z } from "zod";

/**
 * ライセンスを見せるものの種類（R-55）。画面では、この順に分けて並べる。
 * `self` はこのアプリ、`app` は Node.js、`bundled` は Next.js の中に写されているもの、`system` は Debian のパッケージを表す。
 */
export const LICENSE_KINDS = ["self", "app", "library", "font", "data", "bundled", "system"] as const;

const summary = {
  kind: z.enum(LICENSE_KINDS),
  name: z.string(),
  /** 版。元のパッケージに書かれていなければ NULL。 */
  version: z.string().nullable(),
  /** ライセンスの名前。元のパッケージに書かれていなければ NULL。 */
  license: z.string().nullable(),
};

const detail = {
  ...summary,
  /** 配布元か、対応するソースコードの場所。 */
  url: z.url({ protocol: /^https$/ }).nullable(),
  /** 元のパッケージに文が入っていないので、標準の文を見せているか。 */
  isStandardText: z.boolean(),
};

/** `GET /api/v1/licenses` の応答。本文は大きいので、1 件ずつ返す。 */
export const licenseListSchema = z.object({ licenses: z.array(z.object({ id: z.int(), ...summary })) });
export type LicenseList = z.infer<typeof licenseListSchema>;

/** `GET /api/v1/licenses/{id}` の応答。 */
export const licenseSchema = z.object({
  id: z.int(),
  ...detail,
  texts: z.array(z.object({ title: z.string(), body: z.string() })),
});
export type License = z.infer<typeof licenseSchema>;

/** ビルドのときに集めた一覧のファイルの形。`scripts/licenses/` が書き、サーバーが読む。 */
export const licenseIndexSchema = z.array(
  z.object({
    ...detail,
    texts: z.array(z.object({ title: z.string(), file: z.string().regex(/^[0-9a-f]{32}\.txt$/) })),
  }),
);
export type LicenseIndex = z.infer<typeof licenseIndexSchema>;
