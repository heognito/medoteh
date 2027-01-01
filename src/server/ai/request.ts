import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import type { AiReply, AiRequest } from "../../contract/ai.ts";
import { OutboundError, resolveOutbound, type OutboundAddress } from "../outbound.ts";
import { AiError } from "./error.ts";

/** 応答の大きさの上限。モデルの一覧が最も大きい。用法の答えは、読むときにもっと短く制限する。 */
const MAX_REPLY_BYTES = 1024 * 1024;

/** 調べ終えたアドレスに要求を送る。転送には従わず、そのステータスを返す（S-25）。 */
function send(url: URL, addresses: OutboundAddress[], { method, headers, body }: AiRequest, signal: AbortSignal) {
  // もう一度名前を引かせず、調べたアドレスにそのままつなぐ。間に行き先を変えられても、影響を受けない。
  const pinned: LookupFunction = (_host, options, callback) => {
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  };
  const content = body === null ? undefined : Buffer.from(body);
  return new Promise<AiReply>((done, fail) => {
    const outgoing = (url.protocol === "https:" ? https : http).request(
      url,
      {
        method,
        headers: { ...headers, ...(content && { "content-length": content.byteLength }) },
        // 接続を使い回さない。前に調べた相手に、つながったままにしないためである。
        agent: false,
        lookup: pinned,
        signal,
        rejectUnauthorized: true,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.byteLength;
          if (size <= MAX_REPLY_BYTES) return void chunks.push(chunk);
          fail(new AiError("bad_response"));
          outgoing.destroy();
        });
        response.on("end", () =>
          done({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
        response.on("error", fail);
      },
    );
    outgoing.on("error", fail);
    outgoing.end(content);
  });
}

/**
 * 利用者が決めた接続先に、サーバーから要求を送る。
 * サーバーを踏み台にされないように、つなぐ相手、転送、時間、大きさを制限する（S-25）。
 * @param abort 待つのをやめる知らせ。相手への接続も切り、AI に無駄な処理を続けさせない
 * @returns 応答。ステータスと形は調べていない
 * @throws {AiError} つないではいけない相手か、つなげないとき
 */
export async function sendFromServer(request: AiRequest, abort?: AbortSignal): Promise<AiReply> {
  const timeout = AbortSignal.timeout(request.timeoutSeconds * 1000);
  const signal = abort ? AbortSignal.any([timeout, abort]) : timeout;
  const url = new URL(request.url);
  // URL の IPv6 アドレスには括弧が付く。
  const host = url.hostname.replace(/^\[|\]$/g, "");
  try {
    // 名前を引く処理は途中で止められないので、時間が来たら待つのをやめる。
    const expired = new Promise<never>((_done, fail) => signal.addEventListener("abort", () => fail(signal.reason)));
    return await Promise.race([resolveOutbound(host).then((found) => send(url, found, request, signal)), expired]);
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (error instanceof OutboundError) throw new AiError(error.failure);
    if (timeout.aborted) throw new AiError("timeout");
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    throw new AiError(/CERT|SIGNATURE/.test(code) ? "certificate" : "unreachable");
  }
}
