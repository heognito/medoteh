/**
 * `src/contract/` の Zod の定義から `openapi/` を作る。
 * ダミーと本物の応答を同じ定義で検証するために使う（docs/testing/strategy.md）。
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import type { z } from "zod";
import { errorSchema } from "../../src/contract/error.ts";
import { healthSchema } from "../../src/contract/health.ts";
import { accounts } from "./accounts.ts";
import { codes } from "./codes.ts";
import { dosages } from "./dosages.ts";
import { doses } from "./doses.ts";
import { licenses } from "./licenses.ts";
import type { Operation, Routes } from "./operation.ts";
import { records } from "./records.ts";
import { SchemaFiles, type Direction } from "./schemas.ts";
import { shares } from "./shares.ts";

const OUTPUT = path.join(import.meta.dirname, "../../openapi");

const schemas = new SchemaFiles();

/** JSON の本文の定義を作る。 */
const jsonContent = (schema: z.ZodType, io: Direction) => ({ "application/json": { schema: schemas.use(schema, io) } });

/** 操作の説明を、OpenAPI の形に直す。 */
function describe(route: string, { summary, input, output, status = 200 }: Operation) {
  return {
    summary,
    ...(route.includes("{id}") && { parameters: [{ $ref: "common.json#/parameters/Id" }] }),
    ...(input && { requestBody: { required: true, content: jsonContent(input, "input") } }),
    responses: {
      ...(output
        ? { [status]: { description: "成功", content: jsonContent(output, "output") } }
        : { 204: { $ref: "common.json#/responses/Done" } }),
      default: { $ref: "common.json#/responses/Failure" },
    },
  };
}

/** 値だけを変えたオブジェクトを作る。 */
const mapValues = <In, Out>(object: Readonly<Record<string, In>>, change: (value: In, key: string) => Out) =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value, key)]));

const describeAll = (routes: Routes) =>
  mapValues(routes, (methods, route) => mapValues(methods, (operation) => describe(route, operation)));

/** `paths/` のファイルごとの、パスと操作。 */
const paths: Record<string, Record<string, unknown>> = {
  // DB を使えないときも、失敗の形ではなく状態を返すので、ほかの操作とは別に書く。
  health: {
    "/api/v1/health": {
      get: {
        summary: "アプリの状態を返す",
        responses: {
          200: { description: "正常", content: jsonContent(healthSchema, "output") },
          503: { description: "DB を使えない", content: jsonContent(healthSchema, "output") },
        },
      },
    },
  },
  ...mapValues({ accounts, records, dosages, doses, codes, licenses, shares }, describeAll),
};

/** すべての操作に共通の部品。 */
const common = {
  parameters: { Id: { name: "id", in: "path", required: true, schema: { type: "integer" } } },
  responses: {
    Done: { description: "成功" },
    Failure: { description: "失敗", content: jsonContent(errorSchema, "output") },
  },
};

/** パスを `$ref` の中に書ける形に直す（RFC 6901。`{` と `}` は URI に使えない）。 */
const pointer = (route: string) => encodeURIComponent(route.replaceAll("/", "~1"));

const document = {
  // 3.1 は JSON Schema 2020-12 をそのまま使えるので、Zod の出力を変換せずに載せられる。
  openapi: "3.1.0",
  info: { title: "medoteh", version: "1" },
  paths: Object.fromEntries(
    Object.entries(paths).flatMap(([file, routes]) =>
      Object.keys(routes).map((route) => [route, { $ref: `paths/${file}.json#/${pointer(route)}` }]),
    ),
  ),
};

const outputs: Record<string, unknown> = {
  "openapi.json": document,
  "paths/common.json": common,
  ...Object.fromEntries(Object.entries(paths).map(([file, content]) => [`paths/${file}.json`, content])),
  ...Object.fromEntries([...schemas.contents].map(([file, content]) => [`schemas/${file}.json`, content])),
};

// なくなった領域のファイルを残さないよう、作り直す。
for (const folder of ["paths", "schemas"]) rmSync(path.join(OUTPUT, folder), { recursive: true, force: true });
for (const [file, content] of Object.entries(outputs)) {
  const target = path.join(OUTPUT, file);
  mkdirSync(path.dirname(target), { recursive: true });
  // 短い定義を 1 行にまとめ、コミットのときの整形とも同じ結果にする。
  const options = await resolveConfig(target);
  writeFileSync(target, await format(JSON.stringify(content), { ...options, filepath: target }));
}
