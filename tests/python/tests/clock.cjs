/**
 * コンテナの中の Node.js の時計をずらす。テストがこのファイルをコンテナに見せ、`NODE_OPTIONS` で先に読ませる。
 * 配布するイメージには入れない。ずらすのは `Date` だけなので、待ち時間と、TLS の証明書の検証には影響しない。
 */
const shift = Number(process.env.MEDOTEH_TEST_CLOCK_SHIFT_MS);
if (!Number.isFinite(shift)) throw new Error("MEDOTEH_TEST_CLOCK_SHIFT_MS がない");

const RealDate = Date;
const now = () => RealDate.now() + shift;

globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, self) => Reflect.construct(target, args.length === 0 ? [now()] : args, self),
  apply: () => new RealDate(now()).toString(),
  get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
});
RealDate.prototype.constructor = globalThis.Date;
