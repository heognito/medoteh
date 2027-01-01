/** `src/contract/` の Zod の定義を、名前の付いた JSON Schema に直す。 */
import { z } from "zod";
import * as account from "../../src/contract/account.ts";
import * as ai from "../../src/contract/ai.ts";
import * as code from "../../src/contract/code.ts";
import * as common from "../../src/contract/common.ts";
import * as dosage from "../../src/contract/dosage.ts";
import * as error from "../../src/contract/error.ts";
import * as health from "../../src/contract/health.ts";
import * as license from "../../src/contract/license.ts";
import * as notification from "../../src/contract/notification.ts";
import * as passkey from "../../src/contract/passkey.ts";
import * as prescription from "../../src/contract/prescription.ts";
import * as share from "../../src/contract/share.ts";
import * as timing from "../../src/contract/timing.ts";
import * as today from "../../src/contract/today.ts";
import * as unit from "../../src/contract/unit.ts";

/** 出力するファイルの名前は、定義のあるモジュールの名前と同じにする。 */
const modules = {
  account,
  ai,
  code,
  common,
  dosage,
  error,
  health,
  license,
  notification,
  passkey,
  prescription,
  share,
  timing,
  today,
  unit,
};

/** 入力か応答か。Zod は、応答だけで知らない項目を断る定義を作るので、同じ定義でも結果が違うことがある。 */
export type Direction = "input" | "output";

const registry = z.registry<{ id: string }>();
/** 定義の名前から、書き出すファイルの名前を引く。 */
const files = new Map<string, string>();
for (const [file, exported] of Object.entries(modules)) {
  for (const [key, schema] of Object.entries(exported)) {
    if (!(schema instanceof z.ZodType)) continue;
    // 例: `dosageInputSchema` → `DosageInput`
    const id = key.charAt(0).toUpperCase() + key.slice(1).replace(/Schema$/, "");
    if (files.has(id)) throw new Error(`定義の名前が重なっている: ${id}`);
    files.set(id, file);
    registry.add(schema, { id });
  }
}

/** ほかの定義は、名前だけの `$ref` にする。書き出すときに、ファイルの場所に直す。 */
const convert = (io: Direction): Record<string, object> =>
  Object.fromEntries(
    Object.entries(z.toJSONSchema(registry, { io, uri: (id) => id }).schemas).map(([id, schema]) => {
      // 版と名前は、ファイルの中の場所で分かる。残すと `$ref` の起点も変わってしまう。
      delete schema.$schema;
      delete schema.$id;
      return [id, schema];
    }),
  );
const converted = { input: convert("input"), output: convert("output") };

/** 定義の中の `$ref` を、`replace` の結果に置き換える。 */
function mapReferences(value: unknown, replace: (id: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => mapReferences(item, replace));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === "$ref" && typeof item === "string" ? replace(item) : mapReferences(item, replace),
    ]),
  );
}

/** 定義が、直接か間接に使う定義の名前。自分も含む。 */
function reachable(io: Direction, id: string, found = new Set<string>()): Set<string> {
  if (found.has(id)) return found;
  found.add(id);
  mapReferences(converted[io][id], (next) => {
    reachable(io, next, found);
    return next;
  });
  return found;
}

/** 入力と応答で、使う定義まで含めて同じか。 */
const isSame = (id: string) =>
  [...reachable("input", id)].every(
    (used) => JSON.stringify(converted.input[used]) === JSON.stringify(converted.output[used]),
  );

/** 操作が使う定義を集め、ファイルごとに分ける。 */
export class SchemaFiles {
  /** ファイルの名前と、その中の定義。 */
  readonly contents = new Map<string, Record<string, unknown>>();

  /**
   * 定義を、使うものも含めて書き出しに加え、`paths/` から指す `$ref` を返す。
   * @throws `src/contract/` が export していない定義のとき
   */
  use(schema: z.ZodType, io: Direction): { $ref: string } {
    const id = registry.get(schema)?.id;
    if (!id) throw new Error("操作の入力と応答には、src/contract/ が export した定義を使う");
    return { $ref: `../schemas/${this.#add(id, io)}` };
  }

  /** 定義を加え、`schemas/` の中での場所を返す。 */
  #add(id: string, io: Direction): string {
    const file = files.get(id)!;
    // 入力と応答で違う定義は、入力の側の名前を変えて両方を残す。
    const name = io === "output" || isSame(id) || id.endsWith("Input") ? id : `${id}Input`;
    if (name !== id && files.has(name)) throw new Error(`定義の名前が重なっている: ${name}`);
    const location = `${file}.json#/${name}`;
    const content = this.contents.get(file) ?? {};
    this.contents.set(file, content);
    if (name in content) return location;
    // 先に場所を取り、互いに使い合う定義でも止まるようにする。
    content[name] = {};
    content[name] = mapReferences(converted[io][id], (used) => {
      const target = this.#add(used, io);
      return target.startsWith(`${file}.json#`) ? target.slice(`${file}.json`.length) : target;
    });
    return location;
  }
}
