import type { ErrorCode } from "../contract/error.ts";

/** 失敗の種類ごとの HTTP ステータス。 */
const STATUS: Record<ErrorCode, number> = {
  invalid_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  bad_origin: 403,
  not_found: 404,
  already_set_up: 409,
  wrong_setup_code: 403,
  wrong_credentials: 403,
  too_many_attempts: 429,
  login_name_taken: 409,
  weak_password: 400,
  second_factor_required: 403,
  reauthentication_required: 403,
  password_change_required: 403,
  recovery_code_required: 403,
  last_administrator: 409,
  passkey_unavailable: 409,
  passkey_rejected: 403,
  passkey_limit: 409,
  medication_missing: 409,
  unit_name_taken: 409,
  unit_in_use: 409,
  timing_name_taken: 409,
  timing_in_use: 409,
  dosage_name_taken: 409,
  dose_not_takable: 409,
  dose_not_cancellable: 409,
  unknown_code: 400,
  split_code: 400,
  mixed_codes: 400,
  already_imported: 409,
  api_key_required: 400,
  smtp_password_required: 400,
  share_user_not_found: 404,
  share_scope_changed: 409,
  internal: 500,
};

/** 利用者に伝えてよい失敗。services から投げると、対応する応答になる。 */
export class AppError extends Error {
  readonly code: ErrorCode;

  /** @param code 失敗の種類 */
  constructor(code: ErrorCode) {
    super(code);
    this.name = "AppError";
    this.code = code;
  }

  /** 対応する HTTP ステータス。 */
  get status(): number {
    return STATUS[this.code];
  }
}
