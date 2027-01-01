import { isIP } from "node:net";
import nodemailer from "nodemailer";
import type { MailFailure, SmtpConnection } from "../../contract/notification.ts";
import { OutboundError, resolveOutbound } from "../outbound.ts";
import { ICON_ID } from "./icon.ts";

/** 1 通を送り終えるまでの、時間の上限。遅い相手が、ほかの人への通知を遅らせないようにする。 */
const TIMEOUT_MS = 20_000;

/** 差出人として見せる名前。 */
const SENDER_NAME = "medoteh";

/** メールの内容。 */
export interface MailMessage {
  readonly subject: string;
  /** HTML を読まない人とソフトのための、ただの文字の本文。 */
  readonly text: string;
  /** 同じ内容の HTML。`html.ts` で作る。 */
  readonly html: string;
  /** HTML の中で見せるアイコンの PNG。 */
  readonly icon: Buffer;
}

/** 送るのに使うメールサーバー。 */
export interface SmtpTarget extends SmtpConnection {
  /** 認証しなければ `null`。 */
  readonly password: string | null;
}

/** メールを送れなかったこと。相手の応答の文は持たない。 */
export class MailError extends Error {
  readonly failure: MailFailure;

  /** @param failure 送れなかった理由 */
  constructor(failure: MailFailure) {
    super(failure);
    this.name = "MailError";
    this.failure = failure;
  }
}

/** Nodemailer の例外に付く、原因を見分けるための項目。 */
interface SmtpFailure {
  readonly code?: string;
  readonly originalCode?: string;
  readonly command?: string;
  readonly message?: string;
}

/** Nodemailer の例外から、送れなかった理由を決める。文は、証明書の失敗を見分けるときにだけ読む。 */
function failureOf(error: unknown): MailFailure {
  const { code = "", originalCode = "", command, message = "" } = error as SmtpFailure;
  if (/CERT|SIGNATURE|ALTNAME/.test(originalCode) || /certificate/i.test(message)) return "certificate";
  if (code === "ETIMEDOUT") return "timeout";
  if (code === "ETLS" || command === "STARTTLS" || originalCode.startsWith("ERR_SSL")) return "insecure";
  if (code === "EAUTH") return "unauthorized";
  if (command === "MAIL FROM") return "sender_rejected";
  if (command === "RCPT TO") return "recipient_rejected";
  if (code === "ESOCKET" || code === "ECONNECTION") return "unreachable";
  return "rejected";
}

/**
 * 利用者が登録したメールサーバーから、1 通を送る。
 * サーバーを踏み台にされないように、つなぐ相手と時間を制限する（S-29）。
 * @param to 宛先のアドレス
 * @throws {MailError} 送れなかったとき
 */
export async function sendMail(
  target: SmtpTarget,
  to: string,
  { subject, text, html, icon }: MailMessage,
): Promise<void> {
  const { host, port, security, userName, password, sender } = target;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  // 名前を引く処理は途中で止められないので、時間が来たら待つのをやめる。
  const expired = new Promise<never>((_done, fail) =>
    signal.addEventListener("abort", () => fail(new MailError("timeout"))),
  );
  /** 名前を引き、調べたアドレスにつないで送る。 */
  async function send(): Promise<void> {
    const addresses = await resolveOutbound(host);
    // コンテナから IPv6 で外へ出られないことが多いので、IPv4 を先に選ぶ。
    const { address } = addresses.find(({ family }) => family === 4) ?? addresses[0]!;
    const transport = nodemailer.createTransport({
      host: address,
      port,
      secure: security === "tls",
      // 暗号化を選んだら、相手が応じなくても、暗号化しない通信に下げない（S-30）。
      requireTLS: security === "starttls",
      ignoreTLS: security === "none",
      // アドレスでつなぐので、証明書は元の名前で確かめる。
      tls: { rejectUnauthorized: true, ...(isIP(host) === 0 && { servername: host }) },
      ...(userName !== null && { auth: { user: userName, pass: password ?? "" } }),
      connectionTimeout: TIMEOUT_MS / 2,
      greetingTimeout: TIMEOUT_MS / 2,
      socketTimeout: TIMEOUT_MS,
    });
    try {
      await transport.sendMail({
        from: { name: SENDER_NAME, address: sender },
        // 文字列で渡すと、コンマで区切った別の宛先として読まれることがある。
        to: { name: "", address: to },
        subject,
        text,
        html,
        // 外から読み込ませると、開いたことが分かってしまうので、メールの中に入れる（S-32）。
        attachments: [
          {
            cid: ICON_ID,
            content: icon,
            contentType: "image/png",
            contentDisposition: "inline",
            filename: "medoteh.png",
          },
        ],
        // 自動の返信（不在の知らせなど）を送らせない。
        headers: { "Auto-Submitted": "auto-generated" },
        disableFileAccess: true,
        disableUrlAccess: true,
        signal,
      });
    } finally {
      transport.close();
    }
  }
  try {
    await Promise.race([send(), expired]);
  } catch (error) {
    if (error instanceof MailError) throw error;
    if (error instanceof OutboundError) throw new MailError(error.failure);
    throw new MailError(signal.aborted ? "timeout" : failureOf(error));
  }
}
