import packageJson from "../../package.json" with { type: "json" };

/** 動いているアプリの版。リリースのときに package.json を書き換えて変える。 */
export const APP_VERSION: string = packageJson.version;

/** 直接更新できる、メジャーの差の上限（ADR-0003）。 */
const MAX_MAJOR_GAP = 2;

/**
 * 版を、SQLite の `user_version` に入れられる整数にする。桁ごとに 3 桁を使い、大小の順も保つ。
 * `-rc.1` のような試験版の印は、更新できるかの判断に要らないので捨てる。
 * @throws {Error} SemVer の形でないか、どれかの数字が 999 を超えるとき
 */
export function encodeVersion(version: string): number {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:-[0-9A-Za-z.-]+)?$/.exec(version);
  if (!match) throw new Error(`版の形が正しくない: ${version}`);
  return Number(match[1]) * 1_000_000 + Number(match[2]) * 1000 + Number(match[3]);
}

/** {@link encodeVersion} の逆。 */
export function decodeVersion(code: number): string {
  return [Math.floor(code / 1_000_000), Math.floor(code / 1000) % 1000, code % 1000].join(".");
}

/**
 * データを最後に使った版から、今の版へ直接更新できるかを調べる。0.x もメジャー 1 つと数える。
 * @param from データを最後に使った版
 * @param to 今の版
 * @throws {Error} メジャーが 2 つより離れているとき。先に入れるべき版を伝える
 */
export function assertDirectUpgrade(from: string, to: string): void {
  const [fromMajor, toMajor] = [from, to].map((version) => Math.floor(encodeVersion(version) / 1_000_000)) as [
    number,
    number,
  ];
  if (toMajor - fromMajor > MAX_MAJOR_GAP) {
    throw new Error(
      `v${from} のデータを v${to} へ直接は更新できない。先に v${fromMajor + MAX_MAJOR_GAP}.x の最新版で起動する`,
    );
  }
}
