import { z } from "zod";

/** 失敗の種類。画面は `messages/` の `Errors` で文言に直す。 */
export const errorCodeSchema = z.enum([
  "invalid_request",
  "unauthenticated",
  "forbidden",
  "bad_origin",
  "not_found",
  "already_set_up",
  "wrong_setup_code",
  "wrong_credentials",
  "too_many_attempts",
  "login_name_taken",
  "weak_password",
  "second_factor_required",
  "reauthentication_required",
  "password_change_required",
  "recovery_code_required",
  "last_administrator",
  "passkey_unavailable",
  "passkey_rejected",
  "passkey_limit",
  "medication_missing",
  "unit_name_taken",
  "unit_in_use",
  "timing_name_taken",
  "timing_in_use",
  "dosage_name_taken",
  "dose_not_takable",
  "dose_not_cancellable",
  "unknown_code",
  "split_code",
  "mixed_codes",
  "already_imported",
  "api_key_required",
  "smtp_password_required",
  "share_user_not_found",
  "share_scope_changed",
  "internal",
]);

/** {@link errorCodeSchema} の型。 */
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** 失敗したときの、すべての API に共通の応答。 */
export const errorSchema = z.object({ error: z.object({ code: errorCodeSchema }) });
