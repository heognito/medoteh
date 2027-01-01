/**
 * アプリの入口。データの準備、マイグレーション、HTTP と HTTPS の待ち受けを行う。
 * 起動の順番は docs/architecture/overview.md に従う。
 */
import { mkdirSync } from "node:fs";
import { createServer as createHttpServer, type RequestListener, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import path from "node:path";
import { TLSSocket } from "node:tls";
import next from "next";
import { loadConfig } from "./src/server/config.ts";
import { pruneBackups } from "./src/server/db/backup.ts";
import { runMigrations } from "./src/server/db/migrate.ts";
import { openDatabase } from "./src/server/db/client.ts";
import { hasUsers } from "./src/server/repositories/users.ts";
import { startScheduler } from "./src/server/scheduler.ts";
import { issueSetupCode } from "./src/server/setup-code.ts";
import { prepareSecretKey } from "./src/server/secret-box.ts";
import { purgeExpired } from "./src/server/services/purge.ts";
import { getTlsStatus } from "./src/server/tls-status.ts";
import { APP_VERSION } from "./src/server/version.ts";
import { prepareTls, watchProvidedCertificate } from "./src/server/tls.ts";

/** 停止の合図から、処理中の要求を待つ時間。Docker は 10 秒で強制終了するので、それより短くする。 */
const SHUTDOWN_TIMEOUT_MS = 8000;

/** 保存の期間を過ぎたものを調べる間隔。急がないので、毎分の定期処理には入れない。 */
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * 少しずつ送り続ける接続で、サーバーを使い切られないようにする（S-17）。
 * 同時接続数は、家族で使うには十分で、メモリーを使い切らない数にする。
 */
const LIMITS = { headersTimeout: 15_000, requestTimeout: 30_000, connectionsCheckingInterval: 5_000 } as const;
const MAX_CONNECTIONS = 512;
const HANDSHAKE_TIMEOUT_MS = 10_000;

/**
 * 指定したポートで待ち受ける。
 * @param host 受け付ける宛先。省略すると、すべてのアドレスで受け付ける
 * @throws ポートを使えないとき
 */
function listen(server: Server, port: number, host?: string): Promise<void> {
  server.maxConnections = MAX_CONNECTIONS;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host }, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

/** 準備をして、待ち受けを始める。 */
async function start(): Promise<void> {
  console.log(`medoteh v${APP_VERSION}`);
  const config = loadConfig();
  mkdirSync(config.dataDir, { recursive: true });
  prepareSecretKey(config);
  runMigrations({
    databaseFile: config.databaseFile,
    migrationsFolder: path.join(import.meta.dirname, "drizzle"),
    backupsDir: config.backupsDir,
    appVersion: APP_VERSION,
  });
  // 使えない証明書なら、待ち受けを始める前に止まる。
  const credentials = config.tlsEnabled ? await prepareTls(config) : undefined;

  const app = next({ dev: process.argv.includes("--dev"), dir: import.meta.dirname, port: config.httpPort });
  await app.prepare();
  const handle = app.getRequestHandler();

  /**
   * 要求を Next.js に渡す処理を作る。
   * @param trustProxy `X-Forwarded-*` を信用するか
   */
  const createListener =
    (trustProxy: boolean): RequestListener =>
    (request, response) => {
      if (!trustProxy) {
        // 利用者が送った値を信じると、接続元や HTTPS かどうかを偽れる。
        for (const name of Object.keys(request.headers)) {
          if (name === "forwarded" || name.startsWith("x-forwarded-")) delete request.headers[name];
        }
      }
      // 自己署名で送ると、警告を承認して開くことができなくなるので、正式な証明書のときだけ送る。
      if (request.socket instanceof TLSSocket && getTlsStatus().certificate === "provided") {
        response.setHeader("Strict-Transport-Security", "max-age=31536000");
      }
      handle(request, response).catch((error: unknown) => {
        console.error("要求を処理できない:", error);
        if (!response.headersSent) response.statusCode = 500;
        response.end();
      });
    };

  const servers: Server[] = [createHttpServer(LIMITS, createListener(config.trustProxy))];
  // 平文の HTTP は、プロキシを使うか、HTTPS を止めたときだけ外から受け付ける（S-14）。
  // それ以外でも、コンテナのヘルスチェックのために待ち受ける。
  const exposeHttp = config.trustProxy || !config.tlsEnabled;
  await listen(servers[0]!, config.httpPort, exposeHttp ? undefined : "127.0.0.1");
  console.log(`HTTP で待ち受けを始めた: ${config.httpPort}${exposeHttp ? "" : "（コンテナの中だけ）"}`);
  if (!config.tlsEnabled && !config.trustProxy) {
    console.warn("HTTPS を提供していない。暗号化しないまま公開しないこと");
  }

  if (credentials) {
    const server = createHttpsServer(
      { ...LIMITS, handshakeTimeout: HANDSHAKE_TIMEOUT_MS, ...credentials },
      // HTTPS には利用者が直接つなぐので、プロキシを信用する設定でも転送のヘッダーを信じない。
      createListener(false),
    );
    await listen(server, config.httpsPort);
    watchProvidedCertificate(config, (renewed) => server.setSecureContext(renewed));
    servers.push(server);
    console.log(`HTTPS で待ち受けを始めた: ${config.httpsPort}`);
  }

  // 管理者を他人に先に作られないよう、ログを読める人だけが知るコードを求める。
  const database = openDatabase(config.databaseFile);
  if (!hasUsers(database)) console.log(`管理者を作るためのコード: ${issueSetupCode()}`);

  /** 期間を過ぎたものを消す。失敗しても、アプリは動かし続ける。 */
  function purge(): void {
    try {
      pruneBackups(config.backupsDir);
      const { accounts, records } = purgeExpired(database);
      if (accounts > 0) console.log(`期限を過ぎたアカウントを消した: ${accounts}`);
      if (records > 0) console.log(`期限を過ぎたごみ箱の記録を消した: ${records}`);
    } catch (error) {
      console.error("期限を過ぎたものを消せない:", error instanceof Error ? error.name : "");
    }
  }
  purge();
  setInterval(purge, PURGE_INTERVAL_MS).unref();
  startScheduler(config.httpPort, config.tickIntervalSeconds);

  /** 新しい接続を断り、処理中の要求が終わってから止まる。 */
  function shutdown(): void {
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    const closing = servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeIdleConnections();
        }),
    );
    void Promise.all(closing).then(() => process.exit(0));
  }

  // コンテナではこのプロセスが PID 1 になる。明示的に受け取らないと SIGTERM が無視される。
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

// 記録と鍵を扱うので、これから作るファイルは所有者だけが読めるようにする。
process.umask(0o077);

// Next.js は、捕まえられなかった例外を記録するだけで、プロセスを止めない。
// ここで止めないと、HTTPS が動かないまま、正常に見える状態で動き続ける。
start().catch((error: unknown) => {
  console.error("起動できない:", error);
  process.exit(1);
});
