import { readFileSync } from "node:fs";
import path from "node:path";
import type { Entry, Text } from "./output.ts";

/** 本文を書き出す前の 1 件。 */
export type Draft = Omit<Entry, "texts"> & { readonly texts: readonly Text[] };

/**
 * パッケージマネージャーが知らないものを返す。npm のパッケージの中に別の作者のものが入っているときと、
 * データをリポジトリに写したときは、パッケージの一覧だけでは見つからない。
 * @param root リポジトリのルート
 * @param upstream 作者のリポジトリから写した文を、名前を渡して読む関数
 */
export function extraEntries(root: string, upstream: (name: string) => Text[]): Draft[] {
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  const packages = "node_modules";
  return [
    {
      kind: "library",
      name: "ZXing-C++",
      version: null,
      license: "Apache-2.0",
      url: "https://github.com/zxing-cpp/zxing-cpp",
      isStandardText: false,
      texts: [
        { title: "説明", body: "zxing-wasm の WebAssembly に組み込まれている、QR コードを読むライブラリ。" },
        ...upstream("ZXing-C++"),
      ],
    },
    {
      kind: "library",
      name: "SQLite",
      version: null,
      license: "Public domain",
      url: "https://sqlite.org/copyright.html",
      isStandardText: false,
      texts: [
        {
          title: "ソースコードの冒頭の文",
          // 著作権が放棄されているので、ライセンスの文がない。代わりに、作者がソースコードに書いた文を見せる。
          body: /The author disclaims[\s\S]*?than you give\./
            .exec(read(path.join(packages, "better-sqlite3/deps/sqlite3/sqlite3.h")))![0]
            .replaceAll(/^\*\* ?/gm, ""),
        },
      ],
    },
    {
      kind: "data",
      name: "Timezone Boundary Builder（OpenStreetMap）",
      version: null,
      license: "ODbL-1.0",
      url: "https://github.com/evansiroky/timezone-boundary-builder",
      isStandardText: false,
      texts: [
        {
          title: "出典の表示",
          body: [
            "© OpenStreetMap contributors",
            "",
            "位置からタイムゾーンを調べる @photostructure/tz-lookup のデータは、OpenStreetMap から作られた Timezone Boundary Builder のデータを元にしている。",
            "This product contains information from OpenStreetMap, which is made available here under the Open Database License (ODbL): https://opendatacommons.org/licenses/odbl/1-0/",
            "https://www.openstreetmap.org/copyright",
          ].join("\n"),
        },
      ],
    },
    {
      kind: "data",
      name: "SecLists（よく使われるパスワードの一覧）",
      version: null,
      license: "MIT",
      url: "https://github.com/danielmiessler/SecLists",
      isStandardText: false,
      texts: [{ title: "LICENSE", body: read("src/server/common-passwords.LICENSE.txt") }],
    },
  ];
}
