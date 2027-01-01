/**
 * QR を読む WebAssembly を npm のパッケージから `public/zxing/` に写す（ADR-0010）。
 *
 * zxing-wasm の初期設定では外部の CDN から読み込むので、CSP に止められ、使っていることも外に伝わる。
 */
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const packages = path.join(root, "node_modules");
const output = path.join(root, "public/zxing");
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });

copyFileSync(path.join(packages, "zxing-wasm/dist/reader/zxing_reader.wasm"), path.join(output, "zxing_reader.wasm"));
copyFileSync(path.join(packages, "zxing-wasm/LICENSE"), path.join(output, "zxing-wasm.LICENSE.txt"));
// 中身の zxing-cpp は Apache License 2.0 で、その全文を一緒に配る必要がある。パッケージに入っていないので、同じ文の TypeScript のものを使う。
copyFileSync(path.join(packages, "typescript/LICENSE.txt"), path.join(output, "zxing-cpp.LICENSE.txt"));
