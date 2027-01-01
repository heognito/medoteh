import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { hostname } from "node:os";
import path from "node:path";
import { createSecureContext } from "node:tls";
import { generate } from "selfsigned";
import type { ServerStatus } from "../contract/account.ts";
import type { ServerConfig } from "./config.ts";
import { fingerprintProvided, loadProvided } from "./provided-certificate.ts";
import { getTlsStatus, setTlsStatus } from "./tls-status.ts";

/** HTTPS サーバーに渡す、PEM 形式の証明書と鍵。 */
export interface TlsCredentials {
  readonly cert: string;
  readonly key: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** iOS は、有効期間が 825 日を超えるサーバー証明書を拒否する。時計のずれの分だけ短くする。 */
const VALID_DAYS = 820;

/** 期限切れで突然つながらなくなるのを防ぐため、残りがこの日数を切ったら作り直す。 */
const RENEW_BEFORE_DAYS = 30;

/** 管理者が置いた証明書の残りがこの日数を切ったら、更新を促す。自動の更新が動いていれば、ここまで減らない。 */
const WARN_BEFORE_DAYS = 14;

/** 置かれた証明書が変わったかを調べる間隔。 */
const WATCH_INTERVAL_MS = 10_000;

/**
 * 保存済みの証明書を使い続けてよいかを判定する。
 * @param pem 証明書
 * @param hosts 載っている必要があるホスト名と IP アドレス
 */
function isReusable(pem: string, hosts: readonly string[]): boolean {
  const certificate = new X509Certificate(pem);
  const expiresAt = Date.parse(certificate.validTo);
  return (
    expiresAt - Date.now() > RENEW_BEFORE_DAYS * DAY_MS &&
    hosts.every((host) => (isIP(host) ? certificate.checkIP(host) : certificate.checkHost(host)))
  );
}

/**
 * 保存済みの自己署名証明書を返す。なければ作る（ADR-0016）。
 * 起動のたびに作り直すと、端末に登録した証明書が毎回無効になるので、できるだけ同じものを使う。
 */
async function prepareSelfSigned(config: ServerConfig): Promise<TlsCredentials> {
  // 証明書と鍵を 1 つのファイルに入れる。途中で止まっても、組が食い違わない。
  const file = path.join(config.dataDir, "self-signed.json");
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as TlsCredentials;
    // 自動で得るコンテナのホスト名は作り直すたびに変わるので、管理者が指定した名前だけを比べる。
    if (isReusable(saved.cert, config.tlsHosts)) return saved;
  }

  const hosts = [...new Set(["localhost", "127.0.0.1", hostname(), ...config.tlsHosts])];
  const now = Date.now();
  const generated = await generate([{ name: "commonName", value: "medoteh" }], {
    keyType: "ec",
    algorithm: "sha256",
    notBeforeDate: new Date(now - DAY_MS),
    notAfterDate: new Date(now + VALID_DAYS * DAY_MS),
    extensions: [
      // 端末に「信頼する証明書」として登録できるのは、CA の印が付いたものだけである。
      { name: "basicConstraints", cA: true, critical: true },
      { name: "keyUsage", digitalSignature: true, keyCertSign: true, critical: true },
      { name: "extKeyUsage", serverAuth: true },
      {
        name: "subjectAltName",
        altNames: hosts.map((host) => (isIP(host) ? { type: 7, ip: host } : { type: 2, value: host })),
      },
    ],
  });
  const credentials: TlsCredentials = { cert: generated.cert, key: generated.private };
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, JSON.stringify(credentials), { mode: 0o600 });
  renameSync(temporary, file);
  return credentials;
}

/** 用意した証明書の状態を、管理者の画面のために覚える。 */
function report(certificate: ServerStatus["certificate"], expiresAt: Date, warnings: ServerStatus["warnings"]): void {
  setTlsStatus({ certificate, expiresAt: expiresAt.toISOString(), warnings });
}

/**
 * 管理者が置いた証明書を読み、注意が必要な点を知らせる。
 * @returns 何も置かれていなければ `undefined`
 * @throws {Error} 使えないとき
 */
function activateProvided(directory: string): TlsCredentials | undefined {
  const provided = loadProvided(directory);
  if (!provided) return undefined;
  const { cert, key, expiresAt, incompleteChain } = provided;
  // 組み合わせに問題があれば、使い始める前にここで失敗させる。
  createSecureContext({ cert, key });
  const remaining = expiresAt.getTime() - Date.now();
  const warnings: ServerStatus["warnings"] = [];
  if (remaining <= 0) warnings.push("expired");
  else if (remaining < WARN_BEFORE_DAYS * DAY_MS) warnings.push("expires_soon");
  if (incompleteChain) warnings.push("incomplete_chain");
  report("provided", expiresAt, warnings);
  if (warnings.length > 0) console.warn("証明書に注意が必要:", warnings.join(", "));
  return { cert, key };
}

/**
 * HTTPS で使う証明書を用意する。管理者が置いたものを優先し、なければ自己署名を使う。
 * @param config サーバーの設定
 * @returns 証明書と鍵
 * @throws {Error} 管理者が置いた証明書を使えないとき。起動を止めて知らせる
 */
export async function prepareTls(config: ServerConfig): Promise<TlsCredentials> {
  const provided = activateProvided(config.certsDir);
  if (provided) return provided;
  const credentials = await prepareSelfSigned(config);
  report("self_signed", new Date(new X509Certificate(credentials.cert).validTo), []);
  return credentials;
}

/**
 * 管理者が置いた証明書を見張り、変わったら読み直す。更新のたびに再起動しなくて済むようにする。
 * シンボリックリンクや volume では変更の通知が届かないことがあるので、定期的に中身を比べる。
 * @param config サーバーの設定
 * @param apply 新しい証明書を使い始める処理
 */
export function watchProvidedCertificate(config: ServerConfig, apply: (credentials: TlsCredentials) => void): void {
  let current = fingerprintProvided(config.certsDir);
  setInterval(() => {
    try {
      const latest = fingerprintProvided(config.certsDir);
      // 消されたときは、今の証明書を使い続ける。置き換えの途中かもしれない。
      if (latest === undefined || latest === current) return;
      current = latest;
      const credentials = activateProvided(config.certsDir);
      if (credentials) apply(credentials);
      console.log("証明書を読み直した");
    } catch (error) {
      console.error("新しい証明書を使えないので、前のものを使い続ける:", error instanceof Error ? error.message : "");
      const status = getTlsStatus();
      setTlsStatus({ ...status, warnings: [...new Set([...status.warnings, "reload_failed" as const])] });
    }
  }, WATCH_INTERVAL_MS).unref();
}
