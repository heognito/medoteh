import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/** `アドレス/長さ` の並びから、1 つの版の範囲の一覧を作る。 */
function listOf(version: "ipv4" | "ipv6", ranges: readonly string[]): BlockList {
  const list = new BlockList();
  for (const range of ranges) {
    const [address, prefix] = range.split("/") as [string, string];
    list.addSubnet(address, Number(prefix), version);
  }
  return list;
}

/**
 * サーバーから決してつながないアドレス（S-25、S-29）。
 * サーバー自身、リンクローカル、マルチキャスト、未指定、予約済みと、クラウドの管理用のもの。
 * 版ごとに分ける。1 つの一覧に `::ffff:0:0/96` を入れると、Node.js はすべての IPv4 に合うとみなす。
 */
const FORBIDDEN_V4 = listOf("ipv4", [
  ...["0.0.0.0/8", "127.0.0.0/8", "169.254.0.0/16", "192.0.0.0/24", "224.0.0.0/4", "240.0.0.0/4"],
  "100.100.100.200/32",
]);
/** IPv4 を中に埋め込む IPv6 も断る。断るはずの IPv4 を、別の書き方で通させないためである。 */
const FORBIDDEN_V6 = listOf("ipv6", [
  ...["::/96", "::ffff:0:0/96", "64:ff9b::/96", "64:ff9b:1::/48", "2001::/32", "2002::/16", "fe80::/10", "ff00::/8"],
  ...["fd00:ec2::254/128", "fd20:ce::254/128"],
]);

/**
 * サーバーからつないでよいアドレスか。家の中の AI やメールサーバーを使えるように、LAN と VPN のアドレスは許す。
 * @param address IP アドレス。それ以外の文字は断る
 */
function isAllowedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  return version === 6 ? !FORBIDDEN_V6.check(address, "ipv6") : !FORBIDDEN_V4.check(address, "ipv4");
}

/** 名前を引いた結果の 1 つ。 */
export interface OutboundAddress {
  readonly address: string;
  readonly family: number;
}

/** 利用者が決めた接続先に、つなげないこと。 */
export class OutboundError extends Error {
  readonly failure: "address_not_allowed" | "unreachable";

  /** @param failure つなげない理由 */
  constructor(failure: OutboundError["failure"]) {
    super(failure);
    this.name = "OutboundError";
    this.failure = failure;
  }
}

/**
 * 利用者が決めた接続先の名前を引き、つないでよいアドレスだけを返す。
 * 1 つでも許さないアドレスがあれば断る。どれにつながるかを、相手に選ばせないためである。
 * 呼び出し側は、返したアドレスにそのままつなぐ。もう一度名前を引くと、間に行き先を変えられる。
 * @param host 名前か IP アドレス。IPv6 に括弧は付けない
 * @throws {OutboundError}
 */
export async function resolveOutbound(host: string): Promise<OutboundAddress[]> {
  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await lookup(host, { all: true }).catch(() => []);
  if (addresses.length === 0) throw new OutboundError("unreachable");
  if (!addresses.every(({ address }) => isAllowedAddress(address))) throw new OutboundError("address_not_allowed");
  return addresses;
}
