import path from "node:path";
import { z } from "zod";
import { AI_ACCESSES } from "../contract/ai.ts";

/** 空文字の環境変数は、compose などで「未設定」のつもりで渡されるので、未設定として扱う。 */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

/** ポート番号の環境変数。 */
const port = (initial: number) =>
  optionalText.pipe(z.string().default(String(initial)).pipe(z.coerce.number<string>().int().min(1).max(65_535)));

const environmentSchema = z
  .object({
    MEDOTEH_DATA_DIR: optionalText,
    MEDOTEH_TLS: optionalText.pipe(z.enum(["auto", "off"]).default("auto")),
    MEDOTEH_TLS_HOSTS: optionalText,
    MEDOTEH_CERTS_DIR: optionalText,
    MEDOTEH_SECRET_KEY_FILE: optionalText,
    MEDOTEH_HTTP_PORT: port(3000),
    MEDOTEH_HTTPS_PORT: port(3443),
    MEDOTEH_TICK_INTERVAL_SECONDS: optionalText.pipe(
      z.string().default("60").pipe(z.coerce.number<string>().int().min(1).max(3600)),
    ),
    MEDOTEH_PASSWORD_RESET: optionalText.pipe(z.enum(["admin", "recovery-code"]).default("admin")),
    MEDOTEH_AI_ACCESS: optionalText.pipe(z.enum(AI_ACCESSES).default("server")),
    MEDOTEH_TRUST_PROXY: optionalText.pipe(z.enum(["true", "false"]).default("false")),
  })
  .refine((env) => env.MEDOTEH_HTTP_PORT !== env.MEDOTEH_HTTPS_PORT, {
    message: "MEDOTEH_HTTP_PORT と MEDOTEH_HTTPS_PORT は別の番号にする",
  });

/** サーバー全体の設定。 */
export interface ServerConfig {
  /** SQLite、鍵、証明書を置くフォルダーの絶対パス。 */
  readonly dataDir: string;
  /** SQLite のファイルの絶対パス。 */
  readonly databaseFile: string;
  /** スキーマを変える前の控えを置くフォルダーの絶対パス。 */
  readonly backupsDir: string;
  /** HTTPS で待ち受けるか。 */
  readonly tlsEnabled: boolean;
  /** 管理者が用意した証明書を置くフォルダー。空か、なければ自己署名を使う。 */
  readonly certsDir: string;
  /** 秘密情報を暗号化する鍵のファイル。 */
  readonly secretKeyFile: string;
  /** 鍵のファイルを管理者が指定したか。指定されたファイルは、なくても自動で作らない。 */
  readonly secretKeyProvided: boolean;
  readonly httpPort: number;
  readonly httpsPort: number;
  /** 定期処理の間隔（秒）。 */
  readonly tickIntervalSeconds: number;
  /** 管理者によるパスワードの再設定に、本人の復旧コードを必須にするか（S-15）。 */
  readonly recoveryCodeRequired: boolean;
  /** AI のサービスと、サーバーと本人のブラウザのどちらが送受信するか（ADR-0011）。 */
  readonly aiAccess: (typeof AI_ACCESSES)[number];
  /** 自己署名証明書に載せる、追加のホスト名と IP アドレス。 */
  readonly tlsHosts: readonly string[];
  /** リバースプロキシの `X-Forwarded-*` を信用するか。 */
  readonly trustProxy: boolean;
}

/**
 * 環境変数から設定を読む。
 * @param env 読み取る環境変数。省略するとプロセスのもの。
 * @returns 検証済みの設定
 * @throws {z.ZodError} 値が不正なとき。誤った設定のまま動かさず、起動を止めるため。
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = environmentSchema.parse(env);
  // Docker のイメージでは /data を環境変数で指定する。開発中は root の権限が要らない ./data を使う。
  const dataDir = path.resolve(/* turbopackIgnore: true */ parsed.MEDOTEH_DATA_DIR ?? "data");
  return {
    dataDir,
    databaseFile: path.join(dataDir, "medoteh.sqlite"),
    backupsDir: path.join(dataDir, "backups"),
    tlsEnabled: parsed.MEDOTEH_TLS === "auto",
    certsDir: parsed.MEDOTEH_CERTS_DIR ?? "/certs",
    secretKeyFile: parsed.MEDOTEH_SECRET_KEY_FILE ?? path.join(dataDir, "secret.key"),
    secretKeyProvided: parsed.MEDOTEH_SECRET_KEY_FILE !== undefined,
    httpPort: parsed.MEDOTEH_HTTP_PORT,
    httpsPort: parsed.MEDOTEH_HTTPS_PORT,
    tickIntervalSeconds: parsed.MEDOTEH_TICK_INTERVAL_SECONDS,
    recoveryCodeRequired: parsed.MEDOTEH_PASSWORD_RESET === "recovery-code",
    aiAccess: parsed.MEDOTEH_AI_ACCESS,
    tlsHosts: (parsed.MEDOTEH_TLS_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean),
    trustProxy: parsed.MEDOTEH_TRUST_PROXY === "true",
  };
}
