/** 要求がどこから来たか。履歴と、試行回数の制限に使う。 */
export interface RequestOrigin {
  /** 接続元の IP アドレス。 */
  readonly address: string;
  /** 端末の種類の説明。 */
  readonly device: string;
}

/** 名前と、User-Agent の中の目印。上から順に調べるので、ほかを含むものを先に置く。 */
const SYSTEMS = [
  ["iPhone", /iPhone/],
  ["iPad", /iPad/],
  ["Android", /Android/],
  ["Windows", /Windows/],
  ["Mac", /Macintosh/],
  ["Linux", /Linux/],
] as const;
const BROWSERS = [
  ["Edge", /Edg/],
  ["Firefox", /Firefox|FxiOS/],
  ["Chrome", /Chrome|CriOS/],
  ["Safari", /Safari/],
] as const;

/**
 * User-Agent から、本人が端末を見分けるための短い説明を作る。
 * 送った側が自由に書ける値なので、そのまま保存せず、決まった語だけにする。
 */
export function describeDevice(userAgent: string): string {
  const find = (list: readonly (readonly [string, RegExp])[]) =>
    list.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? "?";
  return `${find(SYSTEMS)} / ${find(BROWSERS)}`;
}

/**
 * 試行回数を数える単位を作る。IPv6 では 1 台が多くのアドレスを使えるので、/64 でまとめる。
 * @param address IP アドレス
 */
export function addressGroup(address: string): string {
  if (!address.includes(":") || address.startsWith("::ffff:")) return address;
  // `::` で省略された 0 を補ってから、先頭の 4 組を取り出す。
  const [head = "", tail] = address.split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail?.split(":").filter(Boolean) ?? [];
  const zeros = Array<string>(tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...zeros, ...right].slice(0, 4).join(":");
}
