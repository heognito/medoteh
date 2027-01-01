CREATE TABLE `ai_settings` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`connection` text,
	`api_key` text,
	`version` text NOT NULL,
	`checked_at` integer,
	`check_failure` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`action` text NOT NULL,
	`actor_id` integer,
	`subject_id` integer NOT NULL,
	`address` text NOT NULL,
	`device` text NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subject_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_logs_subject` ON `audit_logs` (`subject_id`,`id`);--> statement-breakpoint
CREATE TABLE `code_sources` (
	`prescription_id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`codec` text NOT NULL,
	`payload` blob NOT NULL,
	`digest` text NOT NULL,
	FOREIGN KEY (`prescription_id`) REFERENCES `prescriptions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `code_sources_digest` ON `code_sources` (`user_id`,`digest`);--> statement-breakpoint
CREATE TABLE `conditions` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conditions_owner_name` ON `conditions` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `dosage_presets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`icon` text NOT NULL,
	`dosage` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dosage_presets_owner_name` ON `dosage_presets` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `dose_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`schedule_id` integer NOT NULL,
	`scheduled_at` integer NOT NULL,
	`day` text NOT NULL,
	`dose_key` text NOT NULL,
	`time_zone` text NOT NULL,
	`amount` integer NOT NULL,
	`hold` text,
	`previous_at` integer,
	FOREIGN KEY (`schedule_id`) REFERENCES `dose_schedules`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dose_events_schedule_time` ON `dose_events` (`schedule_id`,`scheduled_at`,`dose_key`);--> statement-breakpoint
CREATE TABLE `dose_schedules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`medication_id` integer NOT NULL,
	`anchor_day` text NOT NULL,
	`settled_until` integer NOT NULL,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `dose_schedules_medication` ON `dose_schedules` (`medication_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `dose_schedules_active` ON `dose_schedules` (`medication_id`) WHERE "dose_schedules"."ended_at" is null;--> statement-breakpoint
CREATE TABLE `institutions` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "institutions_kind" CHECK("institutions"."kind" in ('hospital', 'pharmacy'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `institutions_owner_kind_name` ON `institutions` (`user_id`,`kind`,`name`);--> statement-breakpoint
CREATE TABLE `medication_status_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`medication_id` integer NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`switched_to` integer,
	`together` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`switched_to`) REFERENCES `prescriptions`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "medication_status_changes_status" CHECK("medication_status_changes"."status" in ('stopped', 'resumed')),
	CONSTRAINT "medication_status_changes_reason" CHECK("medication_status_changes"."reason" in ('switched', 'doctor', 'recovered', 'other')),
	CONSTRAINT "medication_status_changes_stopped" CHECK(("medication_status_changes"."status" = 'stopped') = ("medication_status_changes"."reason" is not null)),
	CONSTRAINT "medication_status_changes_switched" CHECK("medication_status_changes"."switched_to" is null or "medication_status_changes"."reason" = 'switched')
);
--> statement-breakpoint
CREATE INDEX `medication_status_changes_medication` ON `medication_status_changes` (`medication_id`);--> statement-breakpoint
CREATE TABLE `medications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`prescription_id` integer NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`dosage_form` text NOT NULL,
	`dose_amount` integer,
	`unit_id` integer NOT NULL,
	`usage` text NOT NULL,
	`dosage` text,
	`days` integer,
	`total_override` integer,
	`acquired_at` integer,
	`shop_id` integer,
	`purchased_on` text,
	`paid_yen` integer,
	`source` text NOT NULL,
	`fixed_time_zone` text,
	FOREIGN KEY (`prescription_id`) REFERENCES `prescriptions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shop_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "medications_kind" CHECK("medications"."kind" in ('prescription', 'otc')),
	CONSTRAINT "medications_purchase" CHECK("medications"."kind" = 'otc' or ("medications"."shop_id" is null and "medications"."purchased_on" is null and "medications"."paid_yen" is null)),
	CONSTRAINT "medications_dosage_form" CHECK("medications"."dosage_form" in ('internal', 'internal_drops', 'as_needed', 'injection', 'external', 'decoction', 'hot_water', 'material', 'other'))
);
--> statement-breakpoint
CREATE INDEX `medications_prescription` ON `medications` (`prescription_id`);--> statement-breakpoint
CREATE TABLE `notification_settings` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`enabled_at` integer,
	`address` text,
	`doses` integer DEFAULT true NOT NULL,
	`low_stock` integer DEFAULT true NOT NULL,
	`low_stock_days` integer DEFAULT 3 NOT NULL,
	`hide_names` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`owner_id` integer,
	`due_at` integer NOT NULL,
	`schedule_id` integer,
	`audit_id` integer,
	`stop_id` integer,
	`state` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`schedule_id`) REFERENCES `dose_schedules`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`audit_id`) REFERENCES `audit_logs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stop_id`) REFERENCES `share_mail_stops`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notifications_kind" CHECK("notifications"."kind" in ('doses', 'low_stock', 'account', 'share_stopped')),
	CONSTRAINT "notifications_state" CHECK("notifications"."state" in ('pending', 'sent', 'dropped')),
	CONSTRAINT "notifications_schedule" CHECK(("notifications"."kind" = 'low_stock') = ("notifications"."schedule_id" is not null)),
	CONSTRAINT "notifications_audit" CHECK(("notifications"."kind" = 'account') = ("notifications"."audit_id" is not null)),
	CONSTRAINT "notifications_stop" CHECK(("notifications"."kind" = 'share_stopped') = ("notifications"."stop_id" is not null)),
	CONSTRAINT "notifications_owner" CHECK("notifications"."owner_id" is null or "notifications"."kind" in ('doses', 'low_stock'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_audit_id_unique` ON `notifications` (`audit_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_stop_id_unique` ON `notifications` (`stop_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_doses` ON `notifications` (`user_id`,`due_at`) WHERE "notifications"."kind" = 'doses' and "notifications"."owner_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_shared_doses` ON `notifications` (`user_id`,`owner_id`,`due_at`) WHERE "notifications"."kind" = 'doses';--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_schedule_user` ON `notifications` (`schedule_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `notifications_pending` ON `notifications` (`user_id`,`next_attempt_at`) WHERE "notifications"."state" = 'pending';--> statement-breakpoint
CREATE TABLE `one_time_codes` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`code_hash` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "one_time_codes_kind" CHECK("one_time_codes"."kind" in ('backup', 'recovery'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `one_time_codes_user_kind_hash` ON `one_time_codes` (`user_id`,`kind`,`code_hash`);--> statement-breakpoint
CREATE TABLE `own_timings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`icon` text NOT NULL,
	`time` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `own_timings_owner_name` ON `own_timings` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`credential_id` text NOT NULL,
	`public_key` text NOT NULL,
	`domain` text NOT NULL,
	`sign_count` integer NOT NULL,
	`transports` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `passkeys_credential_id_unique` ON `passkeys` (`credential_id`);--> statement-breakpoint
CREATE INDEX `passkeys_user` ON `passkeys` (`user_id`);--> statement-breakpoint
CREATE TABLE `prescription_conditions` (
	`prescription_id` integer NOT NULL,
	`condition_id` integer NOT NULL,
	PRIMARY KEY(`prescription_id`, `condition_id`),
	FOREIGN KEY (`prescription_id`) REFERENCES `prescriptions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`condition_id`) REFERENCES `conditions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `prescriptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`visited_on` text,
	`dispensed_on` text,
	`hospital_id` integer,
	`pharmacy_id` integer,
	`hospital_paid_yen` integer,
	`pharmacy_paid_yen` integer,
	`note` text NOT NULL,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`hospital_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pharmacy_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "prescriptions_kind" CHECK("prescriptions"."kind" in ('visit', 'self_purchase'))
);
--> statement-breakpoint
CREATE INDEX `prescriptions_user` ON `prescriptions` (`user_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token_hash` text NOT NULL,
	`user_id` integer NOT NULL,
	`device` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer NOT NULL,
	`verified_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `share_grants` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner_id` integer NOT NULL,
	`viewer_id` integer NOT NULL,
	`whole` integer NOT NULL,
	`from_day` text,
	`to_day` text,
	`expires_on` text,
	`deletable` integer DEFAULT false NOT NULL,
	`mail` text DEFAULT 'none' NOT NULL,
	`mailed_since` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`viewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "share_grants_other" CHECK("share_grants"."owner_id" <> "share_grants"."viewer_id"),
	CONSTRAINT "share_grants_mail" CHECK("share_grants"."mail" in ('none', 'without_names', 'with_names'))
);
--> statement-breakpoint
CREATE INDEX `share_grants_owner` ON `share_grants` (`owner_id`);--> statement-breakpoint
CREATE INDEX `share_grants_viewer` ON `share_grants` (`viewer_id`,`owner_id`);--> statement-breakpoint
CREATE TABLE `share_mail_stops` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`viewer_id` integer NOT NULL,
	`owner_id` integer NOT NULL,
	`name` text NOT NULL,
	`stopped_at` integer NOT NULL,
	FOREIGN KEY (`viewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_mail_stops_people` ON `share_mail_stops` (`viewer_id`,`owner_id`);--> statement-breakpoint
CREATE TABLE `share_names` (
	`viewer_id` integer NOT NULL,
	`owner_id` integer NOT NULL,
	`name` text NOT NULL,
	PRIMARY KEY(`viewer_id`, `owner_id`),
	FOREIGN KEY (`viewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `share_permissions` (
	`share_id` integer NOT NULL,
	`item` text NOT NULL,
	`level` text NOT NULL,
	PRIMARY KEY(`share_id`, `item`),
	FOREIGN KEY (`share_id`) REFERENCES `share_grants`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "share_permissions_item" CHECK("share_permissions"."item" in ('content', 'conditions', 'payments', 'schedule', 'stock', 'note')),
	CONSTRAINT "share_permissions_level" CHECK("share_permissions"."level" in ('view', 'edit'))
);
--> statement-breakpoint
CREATE TABLE `share_targets` (
	`id` integer PRIMARY KEY NOT NULL,
	`share_id` integer NOT NULL,
	`prescription_id` integer,
	`condition_id` integer,
	`institution_id` integer,
	FOREIGN KEY (`share_id`) REFERENCES `share_grants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`prescription_id`) REFERENCES `prescriptions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`condition_id`) REFERENCES `conditions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`institution_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "share_targets_one" CHECK(("share_targets"."prescription_id" is not null) + ("share_targets"."condition_id" is not null) + ("share_targets"."institution_id" is not null) = 1)
);
--> statement-breakpoint
CREATE INDEX `share_targets_share` ON `share_targets` (`share_id`);--> statement-breakpoint
CREATE INDEX `share_targets_prescription` ON `share_targets` (`prescription_id`);--> statement-breakpoint
CREATE INDEX `share_targets_condition` ON `share_targets` (`condition_id`);--> statement-breakpoint
CREATE INDEX `share_targets_institution` ON `share_targets` (`institution_id`);--> statement-breakpoint
CREATE TABLE `smtp_settings` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`connection` text NOT NULL,
	`password` text,
	`version` text NOT NULL,
	`sent_at` integer,
	`failure` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `stock_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`medication_id` integer NOT NULL,
	`ledger` text NOT NULL,
	`amount` integer NOT NULL,
	`reason` text NOT NULL,
	`dose_event_id` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dose_event_id`) REFERENCES `dose_events`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stock_entries_ledger" CHECK("stock_entries"."ledger" in ('auto', 'manual'))
);
--> statement-breakpoint
CREATE INDEX `stock_entries_medication` ON `stock_entries` (`medication_id`,`ledger`);--> statement-breakpoint
CREATE INDEX `stock_entries_event` ON `stock_entries` (`dose_event_id`,`ledger`);--> statement-breakpoint
CREATE UNIQUE INDEX `stock_entries_dose` ON `stock_entries` (`dose_event_id`,`reason`) WHERE "stock_entries"."ledger" = 'auto' and "stock_entries"."reason" in ('dose', 'cancel');--> statement-breakpoint
CREATE TABLE `timing_settings` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`settings` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `totp_factors` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`secret` text NOT NULL,
	`confirmed_at` integer,
	`last_step` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `units` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer,
	`code` text,
	`name` text,
	`icon` text DEFAULT 'tablet' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "units_code_or_name" CHECK(("units"."user_id" is null) = ("units"."code" is not null) and ("units"."code" is null) = ("units"."name" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `units_code_unique` ON `units` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `units_owner_name` ON `units` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`login_name` text NOT NULL,
	`login_key` text NOT NULL,
	`password_hash` text NOT NULL,
	`is_admin` integer DEFAULT false NOT NULL,
	`password_was_reset` integer DEFAULT false NOT NULL,
	`must_change_password` integer DEFAULT false NOT NULL,
	`activated_at` integer,
	`failed_logins` integer DEFAULT 0 NOT NULL,
	`passkey_handle` text,
	`deleted_at` integer,
	`disabled_at` integer,
	`theme` text DEFAULT 'asayake' NOT NULL,
	`appearance` text DEFAULT 'system' NOT NULL,
	`account_layout` text DEFAULT 'grouped' NOT NULL,
	`locale` text DEFAULT 'ja' NOT NULL,
	`time_zone` text DEFAULT 'Asia/Tokyo' NOT NULL,
	`time_zone_auto` integer DEFAULT false NOT NULL,
	`previous_time_zone` text,
	`time_zone_changed_at` integer,
	`confirm_close_doses` integer DEFAULT true NOT NULL,
	`holder_name` text,
	`manual_stock` integer DEFAULT false NOT NULL,
	`overdue_minutes` integer DEFAULT 120 NOT NULL,
	`today_order` text DEFAULT 'pending_first' NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "users_is_admin_boolean" CHECK("users"."is_admin" in (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_login_key_unique` ON `users` (`login_key`);--> statement-breakpoint
-- 全員に共通の単位（R-04）。持ち主がないので user_id は NULL にする。名前は言語で変わるので、コードだけを入れる。
INSERT INTO `units` (`code`, `icon`) VALUES
	('tablet', 'tablet'),
	('capsule', 'capsule'),
	('packet', 'sachet'),
	('milliliter', 'bottle'),
	('gram', 'jar'),
	('sheet', 'patch'),
	('tube', 'tube'),
	('piece', 'piece'),
	('drop', 'drop'),
	('use', 'spray'),
	('dose', 'powder'),
	('grain', 'grain'),
	('pill', 'ball');
