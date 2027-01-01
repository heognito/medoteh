/**
 * コンテナの中で動かし続け、テストから頼まれた処理を 1 行ずつ行う。毎回 Node.js を起動すると遅いためである。
 * 1 行に、関数の本体 `code` と引数 `args` を JSON で受け取り、結果か失敗の理由を返す。関数の中では、次のものを使える。
 * - `args`: 引数
 * - `load`: アプリのモジュールを読む。例: `await load("server/services/stock.ts")`
 * - `open`: SQLite を開く。処理が終わると閉じるので、DB のファイルを置き換えるテストの邪魔をしない
 */
import { createRequire } from "node:module";
import { createInterface } from "node:readline";

const Database = createRequire("/app/")("better-sqlite3");
const AsyncFunction = (async () => {}).constructor;
const load = (path) => import(`/app/src/${path}`);

for await (const line of createInterface({ input: process.stdin })) {
  const { code, args } = JSON.parse(line);
  const opened = [];
  const open = (options) => {
    opened.push(new Database("/data/medoteh.sqlite", options));
    return opened.at(-1);
  };
  let answer;
  try {
    answer = { result: (await new AsyncFunction("args", "load", "open", code)(args, load, open)) ?? null };
  } catch (error) {
    answer = { error: String(error?.stack ?? error) };
  }
  for (const database of opened) database.close();
  // アプリの処理が開いたものも閉じる。
  globalThis.medotehDatabase?.$client.close();
  delete globalThis.medotehDatabase;
  // アプリが標準出力に書く文と見分けられるようにする。
  console.log(`ANSWER ${JSON.stringify(answer)}`);
}
