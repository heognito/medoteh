import { isIP } from "node:net";
import { cookies } from "next/headers";
import type { z } from "zod";
import { AppError } from "./errors.ts";
import { describeDevice, type RequestOrigin } from "./request-origin.ts";
import type { Site } from "./services/passkeys.ts";
import { assertRecentlyVerified, authenticate, SESSION_SECONDS, type Login } from "./services/sessions.ts";

const SESSION_COOKIE = "medoteh_session";

/** 入力の大きさの上限。処方 1 件には十分で、メモリーを使い切られない大きさにする。 */
const MAX_BODY_BYTES = 1024 * 1024;

/** 失敗を、共通の形の応答にする。 */
function errorResponse(error: AppError): Response {
  return Response.json({ error: { code: error.code } }, { status: error.status });
}

/** 利用者が開いているホスト名とポート。x-forwarded-host は、信用しない設定なら server.ts が消し、Next.js が Host の値を入れる。 */
const hostOf = (request: Request) => request.headers.get("x-forwarded-host") ?? request.headers.get("host");

/**
 * データを変える要求が、このアプリの画面から送られたことを確かめる。
 * ほかのサイトがログイン中の利用者に送らせた要求では、`Origin` がそのサイトになる。
 * @throws {AppError} `bad_origin`
 */
function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== hostOf(request)) throw new AppError("bad_origin");
}

/**
 * Route Handler の共通の処理。`Origin` の確認と、例外から応答への変換を行う。
 * @param request 受け取った要求
 * @param run 処理の本体。返した値を JSON にする。`undefined` なら 204 を返す
 * @param status 成功したときのステータス
 */
export async function respond(
  request: Request,
  run: () => unknown | Promise<unknown>,
  status = 200,
): Promise<Response> {
  try {
    if (request.method !== "GET") assertSameOrigin(request);
    const body = await run();
    // 家族で共有する端末に記録を残さないよう、ブラウザに保存させない。
    const headers = { "cache-control": "no-store" };
    return body === undefined ? new Response(null, { status: 204, headers }) : Response.json(body, { status, headers });
  } catch (error) {
    if (error instanceof AppError) return errorResponse(error);
    // DB の例外の文には、薬の名前などの値が入ることがある。種類だけをログに出す。
    const cause = error instanceof Error ? (error.cause ?? error) : undefined;
    const code = cause instanceof Error && "code" in cause ? String(cause.code) : "";
    console.error(
      "API で予期しない失敗:",
      new URL(request.url).pathname,
      error instanceof Error ? error.name : "",
      code,
    );
    return errorResponse(new AppError("internal"));
  }
}

/**
 * JSON の入力を読み、検証する。
 * @throws {AppError} 形式が違えば `invalid_request`
 */
export async function readBody<Schema extends z.ZodType>(request: Request, schema: Schema): Promise<z.infer<Schema>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) throw new AppError("invalid_request");
    chunks.push(chunk);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new AppError("invalid_request");
  }
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError("invalid_request");
  return result.data;
}

/**
 * URL の ID を読む。
 * @throws {AppError} 正の整数でなければ `not_found`
 */
export async function readId(params: Promise<{ id: string }>): Promise<number> {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError("not_found");
  return id;
}

/** 要求が届いたサイト。パスキーを、このサイトだけで使えるようにするために使う。 */
export function siteOf(request: Request): Site {
  const url = `https://${hostOf(request)}`;
  const domain = URL.canParse(url) ? new URL(url).hostname : "";
  return {
    // 変更する要求では、`respond` が同じホストであることを確かめている。
    origin: request.headers.get("origin") ?? "",
    // IPv6 のアドレスは `[]` で囲まれている。
    domain: domain === "" || domain.startsWith("[") || isIP(domain) ? undefined : domain,
  };
}

/** 要求の接続元と端末。プロキシが足した値だけを信じるので、IP アドレスは最後の 1 つを使う。 */
export function originOf(request: Request): RequestOrigin {
  return {
    address: request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "",
    device: describeDevice(request.headers.get("user-agent") ?? ""),
  };
}

/** ログイン中の利用者とセッション。ログインしていなければ `undefined`。 */
export async function currentLogin(): Promise<Login | undefined> {
  return authenticate((await cookies()).get(SESSION_COOKIE)?.value);
}

/**
 * ログインだけを必須にする。パスワードを変えるまでの間にも使える API でだけ使う。
 * @throws {AppError} `unauthenticated`
 */
export async function requireAnyLogin(): Promise<Login> {
  const login = await currentLogin();
  if (!login) throw new AppError("unauthenticated");
  return login;
}

/**
 * ログインを必須にする。管理者が決めたパスワードを変えていない人は、まだ使えない。
 * @throws {AppError} `unauthenticated`、`password_change_required`
 */
export async function requireLogin(): Promise<Login> {
  const login = await requireAnyLogin();
  if (login.user.mustChangePassword) throw new AppError("password_change_required");
  return login;
}

/**
 * ログインと、最近の本人確認を必須にする。重要な操作で使う（S-10）。
 * @throws {AppError} `unauthenticated`、`password_change_required`、`reauthentication_required`
 */
export async function requireVerifiedLogin(): Promise<Login> {
  const login = await requireLogin();
  assertRecentlyVerified(login);
  return login;
}

/**
 * 管理者であることを必須にする。
 * @param verified 最近の本人確認も必要か。変更する操作では必ず `true` にする
 * @throws {AppError} `unauthenticated`、`password_change_required`、`forbidden`、`reauthentication_required`
 */
export async function requireAdministrator(verified: boolean): Promise<Login> {
  const login = await requireLogin();
  if (!login.user.isAdmin) throw new AppError("forbidden");
  if (verified) assertRecentlyVerified(login);
  return login;
}

/**
 * セッションの Cookie を設定する。
 * @param token 入れるトークン。`undefined` なら Cookie を消す
 */
export async function setSessionCookie(request: Request, token: string | undefined): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token ?? "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    // HTTP だけで使う環境では、Secure を付けるとログインできなくなる。
    secure: request.headers.get("x-forwarded-proto") === "https",
    maxAge: token ? SESSION_SECONDS : 0,
  });
}
