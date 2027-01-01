import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  blob,
  primaryKey,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import { AI_FAILURES, type AiConnection } from "../../contract/ai.ts";
import { AUDIT_ACTIONS } from "../../contract/account.ts";
import type { DosageInput } from "../../contract/dosage.ts";
import { LOW_STOCK_DAYS, MAIL_FAILURES, type SmtpConnection } from "../../contract/notification.ts";
import type { PASSKEY_TRANSPORTS } from "../../contract/passkey.ts";
import { DOSAGE_FORMS } from "../../domain/amount.ts";
import { ACCOUNT_LAYOUTS, APPEARANCES, THEMES, TODAY_ORDERS } from "../../domain/display.ts";
import { LOCALES } from "../../domain/locale.ts";
import { MEDICATION_KINDS, RECORD_KINDS } from "../../domain/kind.ts";
import type { OVERDUE_MINUTES } from "../../domain/schedule.ts";
import { SHARE_ITEMS, SHARE_LEVELS, SHARE_MAILS } from "../../domain/sharing.ts";
import { STOP_REASONS } from "../../domain/stopping.ts";
import { DEFAULT_TIME_ZONE } from "../../domain/time-zone.ts";
import { TIMING_ICONS, type TimingSettings } from "../../domain/timing.ts";
import { UNIT_CODES, UNIT_ICONS } from "../../domain/unit.ts";

/** 時点の列。UTC の UNIX ミリ秒で持つ。 */
const instant = (name: string) => integer(name, { mode: "timestamp_ms" });

/** 列の値を一覧の中だけに制限する式を作る。値はコード内の定数に限る。 */
const oneOf = (column: AnySQLiteColumn, values: readonly string[]) =>
  sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;

/** アカウント。 */
export const users = sqliteTable(
  "users",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** ログインに使う名前。 */
    loginName: text("login_name").notNull(),
    /** 大文字と小文字をそろえたログイン名。見分けにくい別アカウントを作らせないために使う（S-13）。 */
    loginKey: text("login_key").notNull().unique(),
    /** Argon2id のハッシュ。平文は保存しない。 */
    passwordHash: text("password_hash").notNull(),
    /** 管理者か。管理者でも、他人の記録を見る権限は持たない（R-41）。 */
    isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
    /** 管理者がパスワードを再設定したことを、まだ本人が確認していない。 */
    passwordWasReset: integer("password_was_reset", { mode: "boolean" }).notNull().default(false),
    /** 次に使う前に、本人がパスワードを変える必要がある。管理者が決めたものと、短すぎるものが当たる。 */
    mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
    /** 本人が自分でパスワードを決めた最初の時点。NULL なら、まだ一度も使い始めていない。 */
    activatedAt: instant("activated_at"),
    /** ログインに続けて失敗した回数。上限に達したら、管理者が 0 に戻すまで断る（S-07）。 */
    failedLogins: integer("failed_logins").notNull().default(0),
    /** パスキーに入れる、この人を表すでたらめな値。最初に登録するときに決める。ID と違い、ほかのサーバーのものと重ならない。 */
    passkeyHandle: text("passkey_handle"),
    /** 削除した時点。30 日後に完全に消す（R-47）。 */
    deletedAt: instant("deleted_at"),
    /** 停止した時点。NULL なら利用できる。 */
    disabledAt: instant("disabled_at"),
    /** 画面のテーマと明るさ（ADR-0020）。どの端末でも同じ見た目にするため、アカウントに持つ。 */
    theme: text("theme", { enum: THEMES }).notNull().default("asayake"),
    appearance: text("appearance", { enum: APPEARANCES }).notNull().default("system"),
    /** 「アカウント」の設定の見せ方（R-53c）。 */
    accountLayout: text("account_layout", { enum: ACCOUNT_LAYOUTS }).notNull().default("grouped"),
    /** 画面の言語（ADR-0002）。 */
    locale: text("locale", { enum: LOCALES }).notNull().default("ja"),
    /** タイムゾーンの名前（ADR-0015）。日時の表示と、服用の時刻の計算に使う。 */
    timeZone: text("time_zone").notNull().default(DEFAULT_TIME_ZONE),
    /** 端末の位置から、画面がタイムゾーンを決めるか。座標は保存しない。 */
    timeZoneAuto: integer("time_zone_auto", { mode: "boolean" }).notNull().default(false),
    /** 今と時差のある、前にいた場所のタイムゾーン。薬を「元の場所の時刻のまま」にするときの候補にする（ADR-0015）。 */
    previousTimeZone: text("previous_time_zone"),
    /** 時差のある場所へ最後に移った時点。その日の間、案内を出す。 */
    timeZoneChangedAt: instant("time_zone_changed_at"),
    /** 移った後に前の回と近すぎる回を、自動で減らさずに確かめるか（ADR-0015）。 */
    confirmCloseDoses: integer("confirm_close_doses", { mode: "boolean" }).notNull().default(true),
    /** この手帳の持ち主の氏名（R-26）。QR の氏名と比べる。覚えていなければ NULL。本人のほかには見せない。 */
    holderName: text("holder_name"),
    /** 手動の管理が ON か（ADR-0013）。 */
    manualStock: integer("manual_stock", { mode: "boolean" }).notNull().default(false),
    /** 予定の時刻から、「飲んだ」の押し忘れとみなすまでに待つ時間（分、R-14）。 */
    overdueMinutes: integer("overdue_minutes").$type<(typeof OVERDUE_MINUTES)[number]>().notNull().default(120),
    /** 「今日」の回の並び順（R-19a）。 */
    todayOrder: text("today_order", { enum: TODAY_ORDERS }).notNull().default("pending_first"),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [check("users_is_admin_boolean", sql`${table.isAdmin} in (0, 1)`)],
);

/** 持ち主の列。アカウントは停止だけで消さないので、削除の連鎖は設定しない。 */
const owner = () =>
  integer("user_id")
    .notNull()
    .references(() => users.id);

/** 服用の時刻の設定（ADR-0009）。初期値から変えた人の行だけがある。 */
export const timingSettings = sqliteTable("timing_settings", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id),
  /** 生活の時刻、間隔、個別に決めた時刻。いつもまとめて読み書きし、項目では探さないので、JSON で持つ。 */
  settings: text("settings", { mode: "json" }).$type<TimingSettings>().notNull(),
});

/** 利用者が足した、飲む時刻。例: 午後の休憩 15:00 */
export const ownTimings = sqliteTable(
  "own_timings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    name: text("name").notNull(),
    icon: text("icon", { enum: TIMING_ICONS }).notNull(),
    /** 利用者のタイムゾーンでの時刻（`HH:MM`）。 */
    time: text("time").notNull(),
  },
  (table) => [unique("own_timings_owner_name").on(table.userId, table.name)],
);

/** 利用者が名前を付けて保存した用法（R-11c）。薬には内容を写すので、変えても登録済みの薬は変わらない。 */
export const dosagePresets = sqliteTable(
  "dosage_presets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    name: text("name").notNull(),
    icon: text("icon", { enum: TIMING_ICONS }).notNull(),
    /** `medications.dosage` と同じ形。 */
    dosage: text("dosage", { mode: "json" }).$type<DosageInput>().notNull(),
  },
  (table) => [unique("dosage_presets_owner_name").on(table.userId, table.name)],
);

/** 用法の AI 自動判別の設定（R-28）。設定を触った人の行だけがある。送った内容と AI の出力は保存しない。 */
export const aiSettings = sqliteTable("ai_settings", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  /** 秘密でない項目。いつもまとめて読み書きし、項目では探さないので、JSON で持つ。まだ設定していなければ NULL。 */
  connection: text("connection", { mode: "json" }).$type<AiConnection>(),
  /** 暗号化した API キー。認証がなければ NULL（S-28）。 */
  apiKey: text("api_key"),
  /** 接続先を保存するたびに変わる値。前の設定で始めた接続チェックの結果を、今の設定のものにしないために使う。 */
  version: text("version").notNull(),
  /** 今の設定での、最後の接続チェックの時点。まだなら NULL。 */
  checkedAt: instant("checked_at"),
  /** 最後の接続チェックに落ちた理由。合格なら NULL。 */
  checkFailure: text("check_failure", { enum: AI_FAILURES }),
});

/** 通知の設定（R-32 から R-35）。設定を触った人の行だけがある。 */
export const notificationSettings = sqliteTable("notification_settings", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id),
  /** ON にした時点。これより前の回は知らせない。NULL なら OFF。 */
  enabledAt: instant("enabled_at"),
  /** 受け取るアドレス。 */
  address: text("address"),
  doses: integer("doses", { mode: "boolean" }).notNull().default(true),
  lowStock: integer("low_stock", { mode: "boolean" }).notNull().default(true),
  lowStockDays: integer("low_stock_days").notNull().default(LOW_STOCK_DAYS.initial),
  /** 本文の薬の名前を隠すか（S-31）。 */
  hideNames: integer("hide_names", { mode: "boolean" }).notNull().default(false),
});

/** 送信に使うメールサーバー（R-33）。登録した人の行だけがある。 */
export const smtpSettings = sqliteTable("smtp_settings", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id),
  /** 秘密でない項目。いつもまとめて読み書きし、項目では探さないので、JSON で持つ。 */
  connection: text("connection", { mode: "json" }).$type<SmtpConnection>().notNull(),
  /** 暗号化したパスワード。認証がなければ NULL（S-30）。 */
  password: text("password"),
  /** 保存するたびに変わる値。前の設定で送った結果を、今の設定のものにしないために使う。 */
  version: text("version").notNull(),
  /** 今の設定で、最後に送ろうとした時点。まだなら NULL。 */
  sentAt: instant("sent_at"),
  /** 最後に送れなかった理由。送れたら NULL。 */
  failure: text("failure", { enum: MAIL_FAILURES }),
});

/** ログイン中のセッション。 */
export const sessions = sqliteTable(
  "sessions",
  {
    /** 端末の一覧で、1 台を指すための番号。 */
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** トークンの SHA-256。DB が漏れても、そのままログインに使われないようにする。 */
    tokenHash: text("token_hash").notNull().unique(),
    userId: owner(),
    /** 端末の種類の説明。例: `iPhone / Safari` */
    device: text("device").notNull(),
    createdAt: instant("created_at").notNull(),
    lastUsedAt: instant("last_used_at").notNull(),
    /** 最後に本人確認をした時点。重要な操作の前に調べる（S-10）。 */
    verifiedAt: instant("verified_at").notNull(),
  },
  (table) => [index("sessions_user").on(table.userId)],
);

/** TOTP の設定。1 人に 1 つだけ持つ。 */
export const totpFactors = sqliteTable("totp_factors", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id),
  /** 暗号化した鍵。 */
  secret: text("secret").notNull(),
  /** 正しいコードを入力して有効にした時点。NULL なら、登録の途中である。 */
  confirmedAt: instant("confirmed_at"),
  /** 最後に使ったコードの時間枠。同じコードを 2 度使わせないために持つ。 */
  lastStep: integer("last_step").notNull().default(0),
});

/** パスキー（S-09）。秘密の鍵は本人の端末にだけあり、ここには公開鍵を持つ。 */
export const passkeys = sqliteTable(
  "passkeys",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    /** 端末が付けた ID（Base64url）。ログインするときに、これで探す。 */
    credentialId: text("credential_id").notNull().unique(),
    /** COSE の形の公開鍵（Base64url）。 */
    publicKey: text("public_key").notNull(),
    /** 登録したときのドメイン名。パスキーは、ほかのドメイン名では使えない。 */
    domain: text("domain").notNull(),
    /** 使うたびに増える数。前より増えていなければ、写された鍵とみなして断る。数えない端末では、いつも 0 になる。 */
    signCount: integer("sign_count").notNull(),
    transports: text("transports", { mode: "json" }).$type<(typeof PASSKEY_TRANSPORTS)[number][]>().notNull(),
    /** 本人が見分けるための名前。初めは、登録した端末の種類にする。 */
    name: text("name").notNull(),
    createdAt: instant("created_at").notNull(),
    lastUsedAt: instant("last_used_at"),
  },
  (table) => [index("passkeys_user").on(table.userId)],
);

/** 1 回だけ使えるコード。コードそのものではなく、ハッシュを持つ。 */
export const oneTimeCodes = sqliteTable(
  "one_time_codes",
  {
    id: integer("id").primaryKey(),
    userId: owner(),
    /** `backup` は 2 要素認証の予備、`recovery` は管理者による再設定に必要な復旧コード。 */
    kind: text("kind", { enum: ["backup", "recovery"] }).notNull(),
    codeHash: text("code_hash").notNull(),
  },
  (table) => [
    unique("one_time_codes_user_kind_hash").on(table.userId, table.kind, table.codeHash),
    check("one_time_codes_kind", oneOf(table.kind, ["backup", "recovery"])),
  ],
);

/** 認証と管理の操作の履歴（S-11）。薬、病名、入力された文字は入れない。 */
export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    at: instant("at").notNull(),
    action: text("action", { enum: AUDIT_ACTIONS }).notNull(),
    /** 操作した人。ログインの失敗では分からないので NULL にする。 */
    actorId: integer("actor_id").references(() => users.id),
    /** 操作の対象になった人。 */
    subjectId: integer("subject_id")
      .notNull()
      .references(() => users.id),
    address: text("address").notNull(),
    device: text("device").notNull(),
  },
  (table) => [index("audit_logs_subject").on(table.subjectId, table.id)],
);

/**
 * 単位。持ち主が NULL なら、全員に共通のもの。共通の単位はマイグレーションで入れる。
 * 共通のものはコードだけを、利用者が足したものは名前だけを持つ（ADR-0002）。
 */
export const units = sqliteTable(
  "units",
  {
    id: integer("id").primaryKey(),
    userId: integer("user_id").references(() => users.id),
    /** 共通の単位のコード。名前は画面の言語で決まるので、ここには持たない。 */
    code: text("code", { enum: UNIT_CODES }).unique(),
    /** 利用者が付けた名前。翻訳せず、そのまま見せる。 */
    name: text("name"),
    /** 薬のアイコンにもなる（R-04a）。 */
    icon: text("icon", { enum: UNIT_ICONS }).notNull().default("tablet"),
  },
  (table) => [
    unique("units_owner_name").on(table.userId, table.name),
    check(
      "units_code_or_name",
      sql`(${table.userId} is null) = (${table.code} is not null) and (${table.code} is null) = (${table.name} is not null)`,
    ),
  ],
);

/** 病気・症状。 */
export const conditions = sqliteTable(
  "conditions",
  { id: integer("id").primaryKey(), userId: owner(), name: text("name").notNull() },
  (table) => [unique("conditions_owner_name").on(table.userId, table.name)],
);

/** 病院と薬局。市販薬を買った店は薬局として扱う。 */
export const institutions = sqliteTable(
  "institutions",
  {
    id: integer("id").primaryKey(),
    userId: owner(),
    kind: text("kind", { enum: ["hospital", "pharmacy"] }).notNull(),
    name: text("name").notNull(),
  },
  (table) => [
    unique("institutions_owner_kind_name").on(table.userId, table.kind, table.name),
    check("institutions_kind", oneOf(table.kind, ["hospital", "pharmacy"])),
  ],
);

/**
 * 受診 1 回、または自己購入 1 回の記録（ADR-0008）。
 * 自己購入では、店、購入日、金額を薬ごとに持つので、日付、病院、薬局、支払額の列は NULL にする。
 */
export const prescriptions = sqliteTable(
  "prescriptions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    kind: text("kind", { enum: RECORD_KINDS }).notNull(),
    /** 受診日（`YYYY-MM-DD`）。 */
    visitedOn: text("visited_on"),
    /** 調剤日。 */
    dispensedOn: text("dispensed_on"),
    hospitalId: integer("hospital_id").references(() => institutions.id),
    pharmacyId: integer("pharmacy_id").references(() => institutions.id),
    /** 支払額（円）。NULL は未入力で、0 円とは区別する。 */
    hospitalPaidYen: integer("hospital_paid_yen"),
    pharmacyPaidYen: integer("pharmacy_paid_yen"),
    note: text("note").notNull(),
    /** ごみ箱に入れた時点。NULL なら使っている記録。30 日後に完全に消す（R-45）。 */
    deletedAt: instant("deleted_at"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (table) => [
    index("prescriptions_user").on(table.userId),
    check("prescriptions_kind", oneOf(table.kind, RECORD_KINDS)),
  ],
);

/** QR から登録した記録の原文（R-24）。氏名や生年月日を含むので、どの API の応答にも入れない（ADR-0010）。 */
export const codeSources = sqliteTable(
  "code_sources",
  {
    prescriptionId: integer("prescription_id")
      .primaryKey()
      .references(() => prescriptions.id),
    userId: owner(),
    /** 規格の識別子（`src/codecs/` の `id`）。 */
    codec: text("codec").notNull(),
    /** 原文のうち、この記録に関わる部分だけのバイト列。 */
    payload: blob("payload", { mode: "buffer" }).notNull(),
    /** `payload` の SHA-256。同じ内容を 2 度登録しないために使う。 */
    digest: text("digest").notNull(),
  },
  (table) => [unique("code_sources_digest").on(table.userId, table.digest)],
);

/** 処方と病気・症状の対応。 */
export const prescriptionConditions = sqliteTable(
  "prescription_conditions",
  {
    prescriptionId: integer("prescription_id")
      .notNull()
      .references(() => prescriptions.id),
    conditionId: integer("condition_id")
      .notNull()
      .references(() => conditions.id),
  },
  (table) => [primaryKey({ columns: [table.prescriptionId, table.conditionId] })],
);

/** 記録に含まれる薬。量の列は、すべて 10 万倍した整数で持つ。 */
export const medications = sqliteTable(
  "medications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    prescriptionId: integer("prescription_id")
      .notNull()
      .references(() => prescriptions.id),
    /** 処方の中での表示順。 */
    position: integer("position").notNull(),
    /** 処方薬か市販薬か。自己購入の記録には、市販薬だけを入れる（R-06）。 */
    kind: text("kind", { enum: MEDICATION_KINDS }).notNull(),
    name: text("name").notNull(),
    dosageForm: text("dosage_form", { enum: DOSAGE_FORMS }).notNull(),
    doseAmount: integer("dose_amount"),
    unitId: integer("unit_id")
      .notNull()
      .references(() => units.id),
    /** 文で書いた用法か、組み立てた用法の補足。 */
    usage: text("usage").notNull(),
    /** 組み立てた用法（ADR-0009）。いつもまとめて読み書きするので、入力と同じ形の JSON で持つ。量は 10 進の文字列とする。 */
    dosage: text("dosage", { mode: "json" }).$type<DosageInput>(),
    /** 日数。屯服では回数。 */
    days: integer("days"),
    /** 利用者が直接決めた総量。NULL なら用量と日数から計算する。 */
    totalOverride: integer("total_override"),
    /** 購入済みにした時点。NULL なら未購入で、残量と予定を持たない（R-05）。 */
    acquiredAt: instant("acquired_at"),
    /** 市販薬を買った店。受診の記録で NULL なら、記録の薬局で受け取ったものとする。 */
    shopId: integer("shop_id").references(() => institutions.id),
    /** 市販薬の購入日（`YYYY-MM-DD`）。 */
    purchasedOn: text("purchased_on"),
    /** 市販薬の支払額（円）。薬局の支払額に含まれるときは、二重に数えないよう NULL にする。 */
    paidYen: integer("paid_yen"),
    /** 登録元。`added` は、処方を登録した後から足した薬（R-17b）。 */
    source: text("source", { enum: ["manual", "added"] }).notNull(),
    /** どこにいても、この地域の時刻で飲む（ADR-0015）。NULL なら、利用者のタイムゾーンの時刻で飲む。 */
    fixedTimeZone: text("fixed_time_zone"),
  },
  (table) => [
    index("medications_prescription").on(table.prescriptionId),
    check("medications_kind", oneOf(table.kind, MEDICATION_KINDS)),
    // 店、購入日、金額は市販薬だけが持つ（R-06a）。
    check(
      "medications_purchase",
      sql`${table.kind} = 'otc' or (${table.shopId} is null and ${table.purchasedOn} is null and ${table.paidYen} is null)`,
    ),
    check("medications_dosage_form", oneOf(table.dosageForm, DOSAGE_FORMS)),
  ],
);

/** 薬の服用をやめたことと、再開したことの履歴（R-17）。薬ごとの最後の行が、今の状態を表す。行がなければ、やめていない。 */
export const medicationStatusChanges = sqliteTable(
  "medication_status_changes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    medicationId: integer("medication_id")
      .notNull()
      .references(() => medications.id),
    status: text("status", { enum: ["stopped", "resumed"] }).notNull(),
    /** やめた理由。再開した行では NULL。 */
    reason: text("reason", { enum: STOP_REASONS }),
    /** 切り替え先の記録。その記録を完全に消したら NULL にする。 */
    switchedTo: integer("switched_to").references(() => prescriptions.id, { onDelete: "set null" }),
    /** 処方の単位で操作したか。 */
    together: integer("together", { mode: "boolean" }).notNull(),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [
    index("medication_status_changes_medication").on(table.medicationId),
    check("medication_status_changes_status", oneOf(table.status, ["stopped", "resumed"])),
    check("medication_status_changes_reason", oneOf(table.reason, STOP_REASONS)),
    check("medication_status_changes_stopped", sql`(${table.status} = 'stopped') = (${table.reason} is not null)`),
    check("medication_status_changes_switched", sql`${table.switchedTo} is null or ${table.reason} = 'switched'`),
  ],
);

/** 残量を分ける台帳（ADR-0013）。`auto` は予定どおりに飲んだとみなす残量、`manual` は利用者が数える残量。 */
const LEDGERS = ["auto", "manual"] as const;

/**
 * 残量が変わった理由。
 * `start` は数え始め（手動の台帳では、自動の残量に合わせたこと）、`dose` は服薬、`adjust` は利用者による訂正、`return` は未購入に戻したときの打ち消し、
 * `cancel` は服薬の取り消し、`skip` は「飲まなかった」と答えて自動の残量に戻したこと、`unskip` はその取り消し（ADR-0013）。
 */
export const STOCK_REASONS = ["start", "dose", "adjust", "return", "cancel", "skip", "unskip"] as const;

/** 薬の服用の予定。数え始めるたびに 1 行を足し、終わっても履歴として残す。 */
export const doseSchedules = sqliteTable(
  "dose_schedules",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    medicationId: integer("medication_id")
      .notNull()
      .references(() => medications.id),
    /** 「1 日おき」を数え始める日（`YYYY-MM-DD`）。 */
    anchorDay: text("anchor_day").notNull(),
    /** この時点までの服薬は反映した。次の処理は、これより後の回だけを見る。未来なら、その時点から始まる。 */
    settledUntil: instant("settled_until").notNull(),
    createdAt: instant("created_at").notNull(),
    /** 数えるのをやめた時点。NULL なら使っている。 */
    endedAt: instant("ended_at"),
  },
  (table) => [
    index("dose_schedules_medication").on(table.medicationId),
    // 2 つの予定が同時に動くと、同じ回を 2 度減らす。
    uniqueIndex("dose_schedules_active")
      .on(table.medicationId)
      .where(sql`${table.endedAt} is null`),
  ],
);

/** 服薬 1 回分。予定された回と、利用者が記録した頓服の両方が入る。設定や用法を後で変えても、記録した内容は変えない。 */
export const doseEvents = sqliteTable(
  "dose_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scheduleId: integer("schedule_id")
      .notNull()
      .references(() => doseSchedules.id),
    scheduledAt: instant("scheduled_at").notNull(),
    /** どの日の分か（`YYYY-MM-DD`）。0 時を過ぎた回は、前の日になることがある。 */
    day: text("day").notNull(),
    /** 用法の中のどの回か。例: `slot:morning`、`timing:3`。頓服では `as_needed` */
    doseKey: text("dose_key").notNull(),
    /** 時刻を決めたときのタイムゾーン。 */
    timeZone: text("time_zone").notNull(),
    /** 予定の量（10 万倍した整数）。残量が足りなければ、減らした量はこれより少ない。 */
    amount: integer("amount").notNull(),
    /**
     * 移った後に前の回と近すぎて、自動で減らすのを止めた回の状態（ADR-0015）。
     * `waiting` は飲むかの答えを待っていて、`skipped` は飲まないと答えた。NULL なら、ほかの回と同じように減らす。
     */
    hold: text("hold", { enum: ["waiting", "skipped"] }),
    /** 止めたときの、前の回を飲んだ時点。画面で間隔を見せるために使う。 */
    previousAt: instant("previous_at"),
  },
  (table) => [
    // 処理が重なっても、同じ回を 2 度記録しない。
    unique("dose_events_schedule_time").on(table.scheduleId, table.scheduledAt, table.doseKey),
  ],
);

/** 残量の増減の履歴。追記だけを行い、行を変えたり消したりしない。例外は、記録かアカウントの完全な削除だけとする。 */
export const stockEntries = sqliteTable(
  "stock_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    medicationId: integer("medication_id")
      .notNull()
      .references(() => medications.id),
    ledger: text("ledger", { enum: LEDGERS }).notNull(),
    /** 増減の量（10 万倍した整数）。減らすときは負にする。 */
    amount: integer("amount").notNull(),
    reason: text("reason", { enum: STOCK_REASONS }).notNull(),
    /** 服薬による増減なら、その回。 */
    doseEventId: integer("dose_event_id").references(() => doseEvents.id),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [
    index("stock_entries_medication").on(table.medicationId, table.ledger),
    // 服薬ごとに、台帳に書いた行を探す。履歴が長くなっても、全体を読まないようにする。
    index("stock_entries_event").on(table.doseEventId, table.ledger),
    // 自動の残量を二重に減らさない。手動の台帳と「飲まなかった」は、何度でも取り消してやり直せる（ADR-0013）。
    uniqueIndex("stock_entries_dose")
      .on(table.doseEventId, table.reason)
      .where(sql`${table.ledger} = 'auto' and ${table.reason} in ('dose', 'cancel')`),
    check("stock_entries_ledger", oneOf(table.ledger, LEDGERS)),
  ],
);

/**
 * 通知の種類。`doses` は服薬の時刻、`low_stock` は残量が少ないこと、`account` はログインと認証や権限の変更（S-12）、
 * `share_stopped` は受けていた共有の知らせが止まったこと（ADR-0019）。
 */
export const NOTIFICATION_KINDS = ["doses", "low_stock", "account", "share_stopped"] as const;

/** 通知の状態。`dropped` は、期限を過ぎたか、知らせる内容がなくなって、送るのをやめたことを表す。 */
const NOTIFICATION_STATES = ["pending", "sent", "dropped"] as const;

/** メールで知らせること（ADR-0019）。本文は送る直前に作るので、薬の名前や宛先はここに残さない。 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** 受け取る人。 */
    userId: owner(),
    kind: text("kind", { enum: NOTIFICATION_KINDS }).notNull(),
    /** 共有された薬の知らせでの、手帳の持ち主。自分の薬なら NULL。 */
    ownerId: integer("owner_id").references(() => users.id),
    /** 知らせることが起きた時点。服薬では、予定の時刻。 */
    dueAt: instant("due_at").notNull(),
    /** 残量の通知の対象。残量を数え直すと行が変わるので、また知らせる。 */
    scheduleId: integer("schedule_id").references(() => doseSchedules.id),
    /** 操作の知らせの対象。 */
    auditId: integer("audit_id")
      .unique()
      .references(() => auditLogs.id),
    /** 共有の知らせが止まったことの対象。画面で確かめたら一緒に消え、メールは送らない。 */
    stopId: integer("stop_id")
      .unique()
      .references(() => shareMailStops.id, { onDelete: "cascade" }),
    state: text("state", { enum: NOTIFICATION_STATES }).notNull().default("pending"),
    /** 送ろうとした回数と、次に試す時点。 */
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: instant("next_attempt_at").notNull(),
  },
  (table) => [
    // 同じ手帳の同じ時刻の薬は 1 通にまとめ、2 度送らない（R-35）。索引では NULL どうしが違う値になるので、自分の薬は分ける。
    uniqueIndex("notifications_doses")
      .on(table.userId, table.dueAt)
      .where(sql`${table.kind} = 'doses' and ${table.ownerId} is null`),
    uniqueIndex("notifications_shared_doses")
      .on(table.userId, table.ownerId, table.dueAt)
      .where(sql`${table.kind} = 'doses'`),
    // 残量は、受け取る人ごとに 1 回だけ知らせる。
    uniqueIndex("notifications_schedule_user").on(table.scheduleId, table.userId),
    index("notifications_pending")
      .on(table.userId, table.nextAttemptAt)
      .where(sql`${table.state} = 'pending'`),
    check("notifications_kind", oneOf(table.kind, NOTIFICATION_KINDS)),
    check("notifications_state", oneOf(table.state, NOTIFICATION_STATES)),
    check("notifications_schedule", sql`(${table.kind} = 'low_stock') = (${table.scheduleId} is not null)`),
    check("notifications_audit", sql`(${table.kind} = 'account') = (${table.auditId} is not null)`),
    check("notifications_stop", sql`(${table.kind} = 'share_stopped') = (${table.stopId} is not null)`),
    check("notifications_owner", sql`${table.ownerId} is null or ${table.kind} in ('doses', 'low_stock')`),
  ],
);

/**
 * 記録の共有 1 件（ADR-0018）。範囲は `share_targets`、項目ごとの権限は `share_permissions` に持つ。
 * 有効かどうかは保存せず、読むたびに判定する。
 */
export const shareGrants = sqliteTable(
  "share_grants",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** 記録の持ち主。 */
    ownerId: integer("owner_id")
      .notNull()
      .references(() => users.id),
    /** 共有の相手。 */
    viewerId: integer("viewer_id")
      .notNull()
      .references(() => users.id),
    /** すべての記録が対象か。対象をすべて消しても「全部」に変わらないよう、行の有無では表さない。 */
    whole: integer("whole", { mode: "boolean" }).notNull(),
    /** 対象にする記録の日付の範囲（`YYYY-MM-DD`）。両端を含む。NULL なら、その側を制限しない。 */
    fromDay: text("from_day"),
    toDay: text("to_day"),
    /** 使える最後の日（`YYYY-MM-DD`）。持ち主のタイムゾーンで読む。NULL なら無期限（R-44）。 */
    expiresOn: text("expires_on"),
    /** 見える記録を、持ち主のごみ箱に入れてよいか（R-46）。項目の「編集」とは別に許可する。 */
    deletable: integer("deletable", { mode: "boolean" }).notNull().default(false),
    /** 相手が薬の知らせをメールで受け取ることを、許すか（R-35c）。 */
    mail: text("mail", { enum: SHARE_MAILS }).notNull().default("none"),
    /** 相手がこの共有の知らせを ON にした時点。これより前の回は知らせない。NULL なら OFF。 */
    mailedSince: instant("mailed_since"),
    createdAt: instant("created_at").notNull(),
  },
  (table) => [
    index("share_grants_owner").on(table.ownerId),
    index("share_grants_viewer").on(table.viewerId, table.ownerId),
    check("share_grants_other", sql`${table.ownerId} <> ${table.viewerId}`),
    check("share_grants_mail", oneOf(table.mail, SHARE_MAILS)),
  ],
);

/** 共有の列。共有をやめたら、範囲と権限も一緒に消す。 */
const share = () =>
  integer("share_id")
    .notNull()
    .references(() => shareGrants.id, { onDelete: "cascade" });

/** 共有の範囲。1 行が、記録、病気・症状、医療機関のどれか 1 つを指す。どれかに当てはまる記録を対象にする。 */
export const shareTargets = sqliteTable(
  "share_targets",
  {
    id: integer("id").primaryKey(),
    shareId: share(),
    // 指すものを完全に消したら、範囲からも外す。
    prescriptionId: integer("prescription_id").references(() => prescriptions.id, { onDelete: "cascade" }),
    conditionId: integer("condition_id").references(() => conditions.id, { onDelete: "cascade" }),
    institutionId: integer("institution_id").references(() => institutions.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("share_targets_share").on(table.shareId),
    // 指すものを消すときに、表の全体を読まないようにする。
    index("share_targets_prescription").on(table.prescriptionId),
    index("share_targets_condition").on(table.conditionId),
    index("share_targets_institution").on(table.institutionId),
    check(
      "share_targets_one",
      sql`(${table.prescriptionId} is not null) + (${table.conditionId} is not null) + (${table.institutionId} is not null) = 1`,
    ),
  ],
);

/** 共有で許可した項目。行がない項目は、許可していない。 */
export const sharePermissions = sqliteTable(
  "share_permissions",
  {
    shareId: share(),
    item: text("item", { enum: SHARE_ITEMS }).notNull(),
    level: text("level", { enum: SHARE_LEVELS }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.shareId, table.item] }),
    check("share_permissions_item", oneOf(table.item, SHARE_ITEMS)),
    check("share_permissions_level", oneOf(table.level, SHARE_LEVELS)),
  ],
);

/** 共有を受けた人が、持ち主に付けた表示名（R-49）。持ち主には見せない。 */
export const shareNames = sqliteTable(
  "share_names",
  {
    viewerId: integer("viewer_id")
      .notNull()
      .references(() => users.id),
    ownerId: integer("owner_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
  },
  (table) => [primaryKey({ columns: [table.viewerId, table.ownerId] })],
);

/**
 * 受けていた共有の、薬の知らせが止まったこと（ADR-0019）。受けた人が確かめるまで、画面に出す。
 * 共有そのものが消えていることもあるので、共有ではなく持ち主を指し、名前も写しておく。
 */
export const shareMailStops = sqliteTable(
  "share_mail_stops",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** 知らせを受け取っていた人。 */
    viewerId: integer("viewer_id")
      .notNull()
      .references(() => users.id),
    ownerId: integer("owner_id")
      .notNull()
      .references(() => users.id),
    /** 止まったときの、持ち主の表示名かログイン名。 */
    name: text("name").notNull(),
    stoppedAt: instant("stopped_at").notNull(),
  },
  (table) => [uniqueIndex("share_mail_stops_people").on(table.viewerId, table.ownerId)],
);
