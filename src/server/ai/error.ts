import type { AiFailure } from "../../contract/ai.ts";

/** AI のサービスを使えなかったこと。相手の応答の文は持たない。 */
export class AiError extends Error {
  readonly failure: AiFailure;

  /** @param failure 使えなかった理由 */
  constructor(failure: AiFailure) {
    super(failure);
    this.name = "AiError";
    this.failure = failure;
  }
}
