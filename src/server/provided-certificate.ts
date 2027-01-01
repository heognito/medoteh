import { createHash, createPrivateKey, createPublicKey, X509Certificate, type KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { rootCertificates } from "node:tls";
import forge from "node-forge";

/** 証明書か秘密鍵を探すファイル。medoteh の名前に加え、certbot と Kubernetes の名前も受け付ける。 */
const FILE_NAMES = [
  "cert.pem",
  "key.pem",
  "chain.pem",
  "fullchain.pem",
  "privkey.pem",
  "tls.crt",
  "tls.key",
  "ca.crt",
  "cert.p12",
] as const;
const PASSWORD_FILE = "password.txt";

const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----[\s\S]+?-----END \1-----/g;

/** 管理者が用意した証明書。サーバー証明書、中間証明書の順に並べてある。 */
export interface ProvidedCertificate {
  readonly cert: string;
  readonly key: string;
  readonly expiresAt: Date;
  /** ルートまで鎖をたどれないか。中間証明書が足りないか、知らない認証局が発行している。 */
  readonly incompleteChain: boolean;
}

/** 読み取った部品。どのファイルに何が入っていたかは、もう区別しない。 */
interface Parts {
  readonly certificates: X509Certificate[];
  readonly keys: KeyObject[];
}

/** `/certs` にあるファイルを読む。 */
function readFiles(directory: string): { name: string; bytes: Buffer }[] {
  return FILE_NAMES.map((name) => ({ name, file: path.join(directory, name) }))
    .filter(({ file }) => existsSync(file))
    .map(({ name, file }) => ({ name, bytes: readFileSync(file) }));
}

/**
 * 置かれたファイルの内容を表す値を返す。変わったかどうかを調べるために使う。
 * @returns 何も置かれていなければ `undefined`
 */
export function fingerprintProvided(directory: string): string | undefined {
  const files = readFiles(directory);
  if (files.length === 0) return undefined;
  const hash = createHash("sha256");
  for (const { name, bytes } of files) hash.update(`${name}:${bytes.length}:`).update(bytes);
  const passwordFile = path.join(directory, PASSWORD_FILE);
  if (existsSync(passwordFile)) hash.update(readFileSync(passwordFile));
  return hash.digest("hex");
}

/** 最初に成功した読み方の結果を返す。すべて失敗したら `undefined`。 */
function firstSuccess<T>(attempts: readonly (() => T)[]): T | undefined {
  for (const attempt of attempts) {
    try {
      return attempt();
    } catch {
      // 形式が違うだけなので、次の読み方を試す。
    }
  }
  return undefined;
}

/** DER の秘密鍵を、考えられる 3 つの形式で読む。 */
function readDerKey(der: Buffer, passphrase: string | undefined): KeyObject | undefined {
  return firstSuccess(
    (["pkcs8", "pkcs1", "sec1"] as const).map(
      (type) => () => createPrivateKey({ key: der, format: "der", type, passphrase }),
    ),
  );
}

/**
 * PKCS#12 を開く。OpenSSL 3 が読まない古い暗号のファイルもあるので、Node.js ではなく node-forge で読む。
 * EC の鍵と証明書は node-forge が解釈できないので、DER のまま取り出して Node.js に渡す。
 * @returns 開けなければ `undefined`
 */
function readPkcs12(bytes: Buffer, passphrase: string | undefined): Parts | undefined {
  return firstSuccess([
    () => {
      const asn1 = forge.asn1.fromDer(bytes.toString("binary"));
      const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, passphrase ?? "");
      const toDer = (value: forge.asn1.Asn1) => Buffer.from(forge.asn1.toDer(value).getBytes(), "binary");
      const bags = (type: string) => p12.getBags({ bagType: type })[type] ?? [];
      const oids = forge.pki.oids as Record<string, string>;
      return {
        certificates: bags(oids.certBag!).map(
          (bag) => new X509Certificate(toDer(bag.cert ? forge.pki.certificateToAsn1(bag.cert) : bag.asn1)),
        ),
        keys: [...bags(oids.pkcs8ShroudedKeyBag!), ...bags(oids.keyBag!)].map((bag) => {
          const der = toDer(bag.key ? forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(bag.key)) : bag.asn1);
          const key = readDerKey(der, undefined);
          if (!key) throw new Error("PKCS#12 の秘密鍵を読めない");
          return key;
        }),
      };
    },
  ]);
}

/**
 * 1 つのファイルから、証明書と秘密鍵をすべて取り出す。名前ではなく中身で形式を決める。
 * @throws {Error} どの形式でも読めないとき
 */
function readParts(name: string, bytes: Buffer, passphrase: string | undefined): Parts {
  const blocks = [...bytes.toString("latin1").matchAll(PEM_BLOCK)];
  if (blocks.length > 0) {
    const parts: Parts = { certificates: [], keys: [] };
    for (const [block, label = ""] of blocks) {
      if (label.endsWith("CERTIFICATE")) parts.certificates.push(new X509Certificate(block));
      else if (label.endsWith("PRIVATE KEY")) {
        const key = firstSuccess([() => createPrivateKey({ key: block, passphrase })]);
        if (!key) throw new Error(`${name} の秘密鍵を開けない。${PASSWORD_FILE} のパスワードを確かめる`);
        parts.keys.push(key);
      }
      // EC PARAMETERS や DH PARAMETERS は、鍵の中にも同じ情報があるので使わない。
    }
    return parts;
  }
  const certificate = firstSuccess([() => new X509Certificate(bytes)]);
  if (certificate) return { certificates: [certificate], keys: [] };
  const key = readDerKey(bytes, passphrase);
  if (key) return { certificates: [], keys: [key] };
  const pkcs12 = readPkcs12(bytes, passphrase);
  if (pkcs12) return pkcs12;
  throw new Error(`${name} を読めない。形式と、${PASSWORD_FILE} のパスワードを確かめる`);
}

/** 公開鍵を比べられる形にする。 */
const publicKeyOf = (key: KeyObject) => key.export({ type: "spki", format: "der" }).toString("base64");

/** 自分で署名した証明書（ルート）か。 */
const isSelfIssued = (certificate: X509Certificate) => certificate.subject === certificate.issuer;

/** 発行者をたどり、サーバー証明書から順に並べる。端末が持っているルート証明書は含めない。 */
function buildChain(leaf: X509Certificate, others: readonly X509Certificate[]) {
  const chain = [leaf];
  let last = leaf;
  while (!isSelfIssued(last)) {
    const issuer = others.find(
      (candidate) => !chain.includes(candidate) && last.checkIssued(candidate) && last.verify(candidate.publicKey),
    );
    if (!issuer) break;
    if (isSelfIssued(issuer)) return { chain, complete: true };
    chain.push(issuer);
    last = issuer;
  }
  const complete =
    isSelfIssued(last) || rootCertificates.some((pem) => new X509Certificate(pem).subject === last.issuer);
  return { chain, complete };
}

/**
 * フォルダーに置かれた証明書を読む。名前、形式、並びの違いは吸収する。
 * @param directory 置き場所
 * @returns 何も置かれていなければ `undefined`
 * @throws {Error} 読めないか、使う組を 1 つに決められないとき。黙って自己署名に切り替えると、管理者が気づけない
 */
export function loadProvided(directory: string): ProvidedCertificate | undefined {
  const files = readFiles(directory);
  if (files.length === 0) return undefined;
  const passwordFile = path.join(directory, PASSWORD_FILE);
  const passphrase = existsSync(passwordFile) ? readFileSync(passwordFile, "utf8").replace(/\r?\n$/, "") : undefined;

  const parts = files.map(({ name, bytes }) => readParts(name, bytes, passphrase));
  // certbot のように、同じ証明書が複数のファイルに入っていることがあるので、重なりを除く。
  const certificates = [
    ...new Map(parts.flatMap((part) => part.certificates).map((item) => [item.fingerprint256, item])).values(),
  ];
  const keys = [
    ...new Map(parts.flatMap((part) => part.keys).map((key) => [publicKeyOf(createPublicKey(key)), key])).entries(),
  ];
  const pairs = keys.flatMap(([publicKey, key]) =>
    certificates.filter((item) => publicKeyOf(item.publicKey) === publicKey).map((leaf) => ({ leaf, key })),
  );
  if (pairs.length === 0) throw new Error(`${directory} に、組になる証明書と秘密鍵がない`);
  if (pairs.length > 1) throw new Error(`${directory} に、証明書と秘密鍵の組が 2 つ以上ある。使わないものを除く`);

  const { leaf, key } = pairs[0]!;
  const { chain, complete } = buildChain(
    leaf,
    certificates.filter((item) => item !== leaf),
  );
  return {
    cert: chain.map((item) => item.toString()).join(""),
    key: key.export({ type: "pkcs8", format: "pem" }).toString(),
    expiresAt: new Date(leaf.validTo),
    incompleteChain: !complete,
  };
}
