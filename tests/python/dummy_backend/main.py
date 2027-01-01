"""画面のテストで、本物の API の代わりに応答するダミーバックエンド。

状態はメモリーだけに持つ。`/__test__/` の下は、テストから状態を操作するための入口で、
本物の API には存在しない。入力の検証や権限の判定は本物の仕事なので、ここでは行わない。
"""

import asyncio
import base64
import io
import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

import segno
from fastapi import Body, FastAPI
from fastapi.responses import JSONResponse, Response

HealthStatus = Literal["ok", "error"]
SessionState = Literal["setup", "anonymous", "authenticated"]
Json = dict[str, Any]

SETUP_CODE = "dummy-code"
PASSWORD = "dummy long password"
TOTP_CODE = "123456"
CODES = ["AAAA-BBBB-CCCC", "DDDD-EEEE-FFFF"]
SHARE_ITEMS = ["content", "conditions", "payments", "schedule", "stock", "note"]
NOW = "2026-04-01T00:00:00.000Z"
# 「今日」の日付と、時間帯ごとの決まった時刻（UTC）。日本では 6:30、8:00、12:30、19:00、22:00 になる。
TODAY = "2026-04-01"
SLOT_TIMES = {
    "wake": "2026-03-31T21:30:00.000Z",
    "morning": "2026-03-31T23:00:00.000Z",
    "noon": "2026-04-01T03:30:00.000Z",
    "evening": "2026-04-01T10:00:00.000Z",
    "bedtime": "2026-04-01T13:00:00.000Z",
}
# 初めからある単位のコード、アイコン、分類。
SHARED_UNITS = [
    ("tablet", "tablet", "common"),
    ("capsule", "capsule", "common"),
    ("milliliter", "bottle", "common"),
    ("drop", "drop", "other"),
]


def new_user(user_id: int, login_name: str, *, is_admin: bool = False) -> Json:
    """管理者の一覧に出る形のアカウントを作る。"""
    return {
        "id": user_id,
        "loginName": login_name,
        "isAdmin": is_admin,
        "disabled": False,
        "locked": False,
        "totpEnabled": False,
        "purgeAt": None,
    }


def administrator() -> Json:
    """最初からいる管理者を作る。"""
    return new_user(1, "admin", is_admin=True)


def shared_units() -> list[Json]:
    """初めからある単位を作る。"""
    return [
        {"id": index, "code": code, "name": None, "icon": icon, "group": group}
        for index, (code, icon, group) in enumerate(SHARED_UNITS, 1)
    ]


def timing_settings() -> Json:
    """服用の時刻の、初期の設定を作る。"""
    return {
        "times": {"wake": "06:30", "morning": "07:30", "noon": "12:00", "evening": "18:30", "bedtime": "22:30"},
        "offsets": {
            "before_meal": 30,
            "just_before_meal": 5,
            "just_after_meal": 0,
            "after_meal": 30,
            "between_meals": 120,
            "before_bedtime": 30,
        },
        "overrides": [],
        "dayEnd": "25:00",
    }


def notification_settings() -> Json:
    """まだ何も決めていない通知の設定を作る。"""
    return {
        "enabled": False,
        "address": None,
        "doses": True,
        "lowStock": True,
        "lowStockDays": 3,
        "hideNames": False,
        "smtp": None,
        "lastResult": None,
    }


EMPTY_SLIP: Json = {"day": None, "patient": [], "prescriber": [], "groups": [], "notes": [], "dispenser": []}


@dataclass
class State:
    """テストの間だけ保持する状態。"""

    health: HealthStatus = "ok"
    session: SessionState = "authenticated"
    # ログイン中の人が管理者か。
    is_admin: bool = True
    password_was_reset: bool = False
    must_change_password: bool = False
    needs_recovery_code: bool = False
    recovery_code_required: bool = False
    # 本人確認が済んでいるか。False なら、重要な操作の前に求める。
    verified: bool = True
    totp_enabled: bool = False
    # 登録したパスキーと、開いているアドレスのドメイン名。IP アドレスで開いたことにするなら None。
    passkeys: list[Json] = field(default_factory=list)
    passkey_domain: str | None = "localhost"
    other_devices: list[int] = field(default_factory=lambda: [2, 3])
    certificate: str = "provided"
    display: Json = field(
        default_factory=lambda: {"theme": "asayake", "appearance": "system", "accountLayout": "grouped"}
    )
    locale: str = "ja"
    time_zone: Json = field(default_factory=lambda: {"name": "Asia/Tokyo", "auto": False, "previous": None})
    times_moved: bool = False
    stock_settings: Json = field(default_factory=lambda: {"manual": False, "overdueMinutes": 120})
    today_settings: Json = field(default_factory=lambda: {"order": "pending_first"})
    close_doses_settings: Json = field(default_factory=lambda: {"confirm": True})
    holder: Json = field(default_factory=lambda: {"name": None})
    ai: Json = field(default_factory=lambda: {"enabled": False, "access": "server", "connection": None, "check": None})
    # 接続チェックが落ちる理由と、画面から最後に受け取った接続先。
    ai_failure: str | None = None
    received_ai: Json | None = None
    # AI の答え（候補か、失敗の理由）。並びは記録の薬と同じ。`None` の薬には、テストが決めるまで答えない。
    ai_answers: list[Json | None] = field(default_factory=list)
    # 候補を求められた薬の番号。
    asked_medications: list[int] = field(default_factory=list)
    notifications: Json = field(default_factory=notification_settings)
    # テストメールを送れない理由と、画面から最後に受け取ったメールサーバー。
    mail_failure: str | None = None
    received_smtp: Json | None = None
    timing_settings: Json = field(default_factory=timing_settings)
    timings: list[Json] = field(default_factory=list)
    next_timing_id: int = 1
    dosage_presets: list[Json] = field(default_factory=list)
    next_preset_id: int = 1
    users: list[Json] = field(default_factory=lambda: [administrator()])
    prescriptions: list[Json] = field(default_factory=list)
    # ごみ箱に入れた記録の ID と、完全に消した記録の ID。
    trashed: set[int] = field(default_factory=set)
    purged: set[int] = field(default_factory=set)
    next_medication_id: int = 1
    # 今日の「飲んだ」の記録。予定された回には、どの回かを表す `key` が付く。
    doses: list[Json] = field(default_factory=list)
    next_dose_id: int = 1
    # やめている薬の、押し忘れた回。鍵は薬の ID。
    hidden_untaken: dict[int, list[Json]] = field(default_factory=dict)
    units: list[Json] = field(default_factory=shared_units)
    next_unit_id: int = 100
    # 自分が作った共有と、受けた共有の持ち主。持ち主の記録は `prescriptions` に置き、`owner` で見分ける。
    shares: list[Json] = field(default_factory=list)
    next_share_id: int = 1
    handbooks: list[Json] = field(default_factory=list)
    mail_stops: list[Json] = field(default_factory=list)
    # 持ち主ごとの、見せる項目の名前。
    shared_items: dict[int, list[str]] = field(default_factory=dict)
    shared_can: dict[int, Json] = field(default_factory=dict)
    shared_times: dict[str, str] = field(default_factory=dict)
    # QR から読めたことにする記録と、画面から受け取った QR の中身（Base64）。
    code_records: list[Json] = field(default_factory=list)
    received_codes: list[str] = field(default_factory=list)
    # QR から登録した記録の原文。解析は本物の仕事なので、どの記録でも同じものを返す。
    original: Json = field(default_factory=lambda: {"sections": [], "text": "", "slip": EMPTY_SLIP})


app = FastAPI()
state = State()


def no_content() -> Response:
    """本文のない成功の応答を返す。"""
    return Response(status_code=204)


def failure(status: int, code: str) -> JSONResponse:
    """本物と同じ形の、失敗の応答を返す。"""
    return JSONResponse({"error": {"code": code}}, status_code=status)


@app.get("/api/v1/health")
def get_health() -> JSONResponse:
    """設定された状態を、本物と同じ形とステータスで返す。"""
    return JSONResponse({"status": state.health}, status_code=200 if state.health == "ok" else 503)


@app.post("/api/v1/setup")
def set_up(body: Json = Body()) -> Response:
    """決まったコードなら、管理者を作ったことにする。"""
    if body["code"] != SETUP_CODE:
        return failure(403, "wrong_setup_code")
    state.users[0]["loginName"] = body["loginName"]
    state.session = "authenticated"
    return no_content()


@app.get("/api/v1/session")
def get_session() -> Json:
    """ログインの状態を返す。ログイン中の利用者は、いつも最初の人とする。"""
    if state.session != "authenticated":
        return {"state": state.session, "user": None, "version": None}
    user = {**{key: state.users[0][key] for key in ("id", "loginName")}, "isAdmin": state.is_admin}
    flags = {
        "passwordWasReset": state.password_was_reset,
        "mustChangePassword": state.must_change_password,
        "needsRecoveryCode": state.needs_recovery_code,
        "recoveryCodeRequired": state.recovery_code_required,
        "totpEnabled": state.totp_enabled,
        "passkeyDomains": sorted({passkey["domain"] for passkey in state.passkeys}),
        "display": state.display,
        "locale": state.locale,
        "timeZone": state.time_zone,
        "stock": state.stock_settings,
        "today": state.today_settings,
        "closeDoses": state.close_doses_settings,
        "holder": state.holder,
    }
    return {"state": state.session, "user": {**user, **flags}, "version": "1.2.3"}


@app.post("/api/v1/session")
def log_in(body: Json = Body()) -> Response:
    """決まったパスワードならログインする。"""
    if body["password"] != PASSWORD:
        return failure(403, "wrong_credentials")
    if state.totp_enabled and "code" not in body:
        return failure(403, "second_factor_required")
    if state.totp_enabled and body["code"] != TOTP_CODE:
        return failure(403, "wrong_credentials")
    state.session = "authenticated"
    return no_content()


@app.delete("/api/v1/session")
def log_out() -> Response:
    """ログアウトする。"""
    state.session = "anonymous"
    return no_content()


@app.delete("/api/v1/session/notice")
def acknowledge_notice() -> Response:
    """再設定の知らせを確認済みにする。"""
    state.password_was_reset = False
    return no_content()


@app.put("/api/v1/account/password")
def change_password(body: Json = Body()) -> Response:
    """今のパスワードが合っていれば、変えたことにする。"""
    if body["currentPassword"] != PASSWORD:
        return failure(403, "wrong_credentials")
    state.must_change_password = False
    return no_content()


@app.put("/api/v1/account/display")
def change_display(body: Json = Body()) -> Response:
    """画面のテーマと明るさを覚える。"""
    state.display = body
    return no_content()


@app.put("/api/v1/account/locale")
def change_locale(body: Json = Body()) -> Response:
    """画面の言語を覚える。"""
    state.locale = body["locale"]
    return no_content()


@app.put("/api/v1/account/time-zone")
def change_time_zone(body: Json = Body()) -> Response:
    """タイムゾーンと、その決め方を覚える。"""
    moved = body["name"] != state.time_zone["name"]
    state.time_zone = {**body, "previous": state.time_zone["name"] if moved else state.time_zone["previous"]}
    return no_content()


@app.put("/api/v1/account/holder")
def change_holder(body: Json = Body()) -> Response:
    """手帳の持ち主の氏名を覚える。"""
    state.holder = body
    return no_content()


@app.put("/api/v1/account/close-doses")
def change_close_doses_settings(body: Json = Body()) -> Response:
    """移った後に近すぎる回を確かめるかを覚える。"""
    state.close_doses_settings = body
    return no_content()


@app.put("/api/v1/account/today")
def change_today_settings(body: Json = Body()) -> Response:
    """「今日」の画面の見せ方を覚える。"""
    state.today_settings = body
    return no_content()


@app.put("/api/v1/account/stock")
def change_stock_settings(body: Json = Body()) -> Response:
    """残量の管理のしかたを覚え、手動の残量を自動の残量から始める。"""
    switched = body["manual"] != state.stock_settings["manual"]
    state.stock_settings = body
    if not switched:
        return no_content()
    for record in state.prescriptions:
        for stock in (item["stock"] for item in record["medications"] if item["stock"]):
            stock["manualAmount"] = stock["amount"] if body["manual"] and stock["automatic"] else None
            stock["untaken"] = []
    return no_content()


@app.get("/api/v1/timings")
def get_timings() -> Json:
    """服用の時刻の設定と、足した時刻を返す。"""
    return {"settings": state.timing_settings, "own": sorted(state.timings, key=lambda item: item["time"])}


@app.post("/api/v1/timings", status_code=201, response_model=None)
def create_timing(body: Json = Body()) -> Json | JSONResponse:
    """自分の時刻を足す。"""
    if any(item["name"] == body["name"] for item in state.timings):
        return failure(409, "timing_name_taken")
    timing = {**body, "id": state.next_timing_id}
    state.next_timing_id += 1
    state.timings.append(timing)
    return timing


@app.put("/api/v1/timings/{timing_id}")
def update_timing(timing_id: int, body: Json = Body()) -> Response:
    """自分の時刻を変える。"""
    next(item for item in state.timings if item["id"] == timing_id).update(body)
    return no_content()


@app.delete("/api/v1/timings/{timing_id}")
def delete_timing(timing_id: int) -> Response:
    """自分の時刻を消す。"""
    dosages = [item["dosage"] for record in state.prescriptions for item in record["medications"]]
    if any(
        dose["timing"] and dose["timing"]["id"] == timing_id
        for item in dosages
        if item
        for dose in item.get("doses", [])
    ):
        return failure(409, "timing_in_use")
    state.timings = [item for item in state.timings if item["id"] != timing_id]
    return no_content()


@app.put("/api/v1/account/timings")
def change_timing_settings(body: Json = Body()) -> Response:
    """生活の時刻と間隔を覚える。"""
    state.timing_settings = body
    return no_content()


@app.get("/api/v1/account/ai")
def get_ai_settings() -> Json:
    """用法の AI 自動判別の設定を返す。"""
    return state.ai


@app.put("/api/v1/account/ai")
def switch_ai(body: Json = Body()) -> Response:
    """ON か OFF を覚える。"""
    if body["enabled"] and not state.verified:
        return failure(403, "reauthentication_required")
    state.ai = {**state.ai, "enabled": body["enabled"]}
    return no_content()


@app.put("/api/v1/account/ai/connection")
def save_ai_connection(body: Json = Body()) -> Response:
    """接続先を覚える。キーの扱いの決まりは、本物の仕事とする。"""
    state.received_ai = body
    current = state.ai["connection"]
    has_key = body["apiKey"] is not None if "apiKey" in body else bool(current and current["hasApiKey"])
    connection = {key: value for key, value in body.items() if key != "apiKey"}
    state.ai = {**state.ai, "connection": {**connection, "hasApiKey": has_key}, "check": None}
    return no_content()


@app.delete("/api/v1/account/ai/connection")
def delete_ai_connection() -> Response:
    """接続先を消す。"""
    state.ai = {**state.ai, "enabled": False, "connection": None, "check": None}
    return no_content()


@app.get("/api/v1/account/notifications")
def get_notification_settings() -> Json:
    """通知の設定を返す。"""
    return state.notifications


@app.put("/api/v1/account/notifications")
def save_notification_settings(body: Json = Body()) -> Response:
    """通知の設定を覚える。ON と OFF、宛先を変えるときだけ、本人確認を求める。"""
    if any(body[key] != state.notifications[key] for key in ("enabled", "address")) and not state.verified:
        return failure(403, "reauthentication_required")
    state.notifications = {**state.notifications, **body}
    return no_content()


@app.put("/api/v1/account/notifications/smtp")
def save_smtp(body: Json = Body()) -> Response:
    """メールサーバーを覚える。パスワードの扱いの決まりは、本物の仕事とする。"""
    if not state.verified:
        return failure(403, "reauthentication_required")
    state.received_smtp = body
    connection = {key: value for key, value in body.items() if key != "password"}
    smtp = {**connection, "hasPassword": body["userName"] is not None}
    state.notifications = {**state.notifications, "smtp": smtp, "lastResult": None}
    return no_content()


@app.delete("/api/v1/account/notifications/smtp")
def delete_smtp() -> Response:
    """メールサーバーを消す。"""
    state.notifications = {**state.notifications, "smtp": None, "lastResult": None}
    return no_content()


@app.post("/api/v1/account/notifications/test", response_model=None)
def send_test_mail() -> Json | JSONResponse:
    """テストメールを送ったことにし、決めた結果を返す。"""
    if state.notifications["smtp"] is None or state.notifications["address"] is None:
        return failure(404, "not_found")
    state.notifications = {**state.notifications, "lastResult": {"at": NOW, "failure": state.mail_failure}}
    return state.notifications


@app.get("/__test__/smtp")
def get_received_smtp() -> Json | None:
    """画面から最後に受け取ったメールサーバーを返す。"""
    return state.received_smtp


def ai_request(path: str, body: str | None) -> Json:
    """ブラウザに送らせる要求を作る。画面の CSP で送れるように、行き先は画面と同じサーバーにする。"""
    url = f"http://localhost:3100/api/v1{path}"
    method = "GET" if body is None else "POST"
    return {"url": url, "method": method, "headers": {"x-sample": "1"}, "body": body, "timeoutSeconds": 5}


@app.post("/api/v1/account/ai/check", response_model=None)
def check_ai(body: Json = Body()) -> Json | JSONResponse:
    """接続を確かめたことにし、決めた結果を返す。"""
    if state.ai["connection"] is None:
        return failure(404, "not_found")
    if state.ai["access"] == "browser" and body["relayed"] is None:
        relay = {"version": "1", "request": ai_request("/health", None)}
        return {"settings": state.ai, "relay": relay}
    reply = body["relayed"]["reply"] if body["relayed"] else {"status": 200}
    state.ai = {**state.ai, "check": {"at": NOW, "failure": reply.get("failure", state.ai_failure)}}
    return {"settings": state.ai, "relay": None}


@app.post("/api/v1/account/ai/models")
def list_ai_models(body: Json = Body()) -> Json:
    """決まったモデルを返す。"""
    if state.ai["access"] == "browser" and body["reply"] is None:
        return {"models": [], "failure": None, "request": ai_request("/health", None)}
    if state.ai_failure:
        return {"models": [], "failure": state.ai_failure, "request": None}
    return {"models": ["sample-large", "sample-small"], "failure": None, "request": None}


@app.post("/api/v1/ai-suggestions", response_model=None)
async def suggest_dosage(body: Json = Body()) -> Json | JSONResponse:
    """AI に読ませたことにし、テストが決めた答えを返す。"""
    # 待つ間に次のテストが状態を作り直しても、前の状態だけを見る。
    current = state
    if not current.ai["enabled"]:
        return failure(404, "not_found")
    index = body["medication"]
    if current.ai["access"] == "browser" and body["relayed"] is None:
        relay = {"version": "1", "request": ai_request("/health", None)}
        return {"dosage": None, "failure": None, "relay": relay}
    current.asked_medications.append(index)
    # 答えるまで待つ。画面が先に離れても残り続けないように、時間を決めておく。
    for _ in range(200):
        if current.ai_answers[index] is not None:
            break
        await asyncio.sleep(0.05)
    return {"dosage": None, "failure": None, "relay": None, **(current.ai_answers[index] or {})}


@app.get("/__test__/asked-medications")
def get_asked_medications() -> list[int]:
    """AI の候補を求められた薬の番号を返す。"""
    return state.asked_medications


@app.get("/__test__/ai")
def get_received_ai() -> Json | None:
    """画面から最後に受け取った接続先を返す。"""
    return state.received_ai


def signature_options(allowed: list[Json]) -> Json:
    """パスキーで署名するときの条件を作る。署名は確かめないので、署名させる値も決まったものにする。"""
    return {
        "challenge": "AAAAAAAAAAAAAAAAAAAAAA",
        "rpId": state.passkey_domain,
        "timeout": 60_000,
        "allowCredentials": allowed,
        "userVerification": "required",
    }


def passkey_descriptors() -> list[Json]:
    """登録したパスキーを、ブラウザに伝える形にする。"""
    return [{"type": "public-key", "id": passkey["credential"], "transports": []} for passkey in state.passkeys]


def is_registered(body: Json) -> bool:
    """登録したパスキーで署名したか。"""
    return any(passkey["credential"] == body["id"] for passkey in state.passkeys)


@app.post("/api/v1/session/passkey/options", response_model=None)
def start_passkey_login() -> Json | JSONResponse:
    """パスキーでログインするときの条件を返す。"""
    return signature_options([]) if state.passkey_domain else failure(409, "passkey_unavailable")


@app.post("/api/v1/session/passkey")
def log_in_with_passkey(body: Json = Body()) -> Response:
    """登録したパスキーならログインする。"""
    if not is_registered(body):
        return failure(403, "passkey_rejected")
    state.session = "authenticated"
    return no_content()


@app.post("/api/v1/session/verification/options")
def start_passkey_verification() -> Json:
    """パスキーで本人確認をするときの条件を返す。"""
    return signature_options(passkey_descriptors())


@app.get("/api/v1/account/passkeys")
def list_passkeys() -> Json:
    """登録したパスキーを返す。"""
    hidden = {"credential"}
    shown = [{key: value for key, value in passkey.items() if key not in hidden} for passkey in state.passkeys]
    return {"domain": state.passkey_domain, "passkeys": shown}


@app.post("/api/v1/account/passkeys/options", response_model=None)
def start_passkey() -> Json | JSONResponse:
    """パスキーを作るときの条件を返す。"""
    if not state.verified:
        return failure(403, "reauthentication_required")
    return {
        "challenge": "AAAAAAAAAAAAAAAAAAAAAA",
        "rp": {"name": "medoteh", "id": state.passkey_domain},
        "user": {"id": "ZHVtbXk", "name": "admin", "displayName": "admin"},
        "pubKeyCredParams": [{"type": "public-key", "alg": -7}],
        "timeout": 60_000,
        "attestation": "none",
        "excludeCredentials": passkey_descriptors(),
        "authenticatorSelection": {
            "residentKey": "required",
            "requireResidentKey": True,
            "userVerification": "required",
        },
    }


@app.post("/api/v1/account/passkeys")
def add_passkey(body: Json = Body()) -> Response:
    """パスキーを、確かめずに登録する。"""
    passkey = {"id": len(state.passkeys) + 1, "name": "Android / Chrome", "domain": state.passkey_domain}
    state.passkeys.append({**passkey, "createdAt": NOW, "lastUsedAt": None, "credential": body["id"]})
    return no_content()


@app.put("/api/v1/account/passkeys/{passkey_id}")
def rename_passkey(passkey_id: int, body: Json = Body()) -> Response:
    """名前を変える。"""
    next(passkey for passkey in state.passkeys if passkey["id"] == passkey_id)["name"] = body["name"]
    return no_content()


@app.delete("/api/v1/account/passkeys/{passkey_id}")
def remove_passkey(passkey_id: int) -> Response:
    """パスキーを消す。"""
    state.passkeys = [passkey for passkey in state.passkeys if passkey["id"] != passkey_id]
    return no_content()


@app.put("/api/v1/session/verification")
def verify_again(body: Json = Body()) -> Response:
    """決まったパスワードか、登録したパスキーなら、本人確認を済んだことにする。"""
    if "passkey" in body:
        if not is_registered(body["passkey"]):
            return failure(403, "passkey_rejected")
    elif body["password"] != PASSWORD:
        return failure(403, "wrong_credentials")
    state.verified = True
    return no_content()


@app.delete("/api/v1/account")
def delete_account() -> Response:
    """自分を削除したことにし、ログアウトする。"""
    if not state.verified:
        return failure(403, "reauthentication_required")
    state.session = "anonymous"
    return no_content()


@app.post("/api/v1/account/totp", response_model=None)
def start_totp() -> Json | JSONResponse:
    """決まった鍵を返す。"""
    if not state.verified:
        return failure(403, "reauthentication_required")
    secret = "JBSWY3DPEHPK3PXP"
    return {"secret": secret, "uri": f"otpauth://totp/medoteh:admin?secret={secret}&issuer=medoteh"}


@app.put("/api/v1/account/totp", response_model=None)
def confirm_totp(body: Json = Body()) -> Json | JSONResponse:
    """決まったコードなら、TOTP を有効にする。"""
    if body["code"] != TOTP_CODE:
        return failure(403, "wrong_credentials")
    state.totp_enabled = True
    return {"codes": CODES}


@app.delete("/api/v1/account/totp")
def disable_totp() -> Response:
    """TOTP をやめる。"""
    state.totp_enabled = False
    return no_content()


@app.post("/api/v1/account/backup-codes")
def renew_backup_codes() -> Json:
    """決まった予備コードを返す。"""
    return {"codes": CODES}


@app.post("/api/v1/account/recovery-code")
def issue_recovery_code() -> Json:
    """決まった復旧コードを返す。"""
    state.needs_recovery_code = False
    return {"codes": CODES[:1]}


@app.get("/api/v1/account/devices")
def list_devices() -> Json:
    """今の端末と、ほかの端末を返す。"""
    return {
        "devices": [
            {
                "id": device_id,
                "device": "Android / Chrome" if device_id == 1 else f"端末 {device_id}",
                "createdAt": NOW,
                "lastUsedAt": NOW,
                "current": device_id == 1,
            }
            for device_id in [1, *state.other_devices]
        ]
    }


@app.delete("/api/v1/account/devices")
def revoke_other_devices() -> Response:
    """今の端末だけを残す。"""
    state.other_devices = []
    return no_content()


@app.delete("/api/v1/account/devices/{device_id}")
def revoke_device(device_id: int) -> Response:
    """端末を 1 台消す。"""
    if device_id not in state.other_devices:
        return failure(404, "not_found")
    state.other_devices.remove(device_id)
    return no_content()


@app.get("/api/v1/account/history")
def get_history() -> Json:
    """決まった履歴を返す。"""
    entry = {"at": NOW, "address": "192.0.2.1", "device": "Android / Chrome"}
    return {
        "entries": [
            {**entry, "id": 2, "action": "password_reset", "byOther": True},
            {**entry, "id": 1, "action": "login", "byOther": False},
        ]
    }


LICENSES: list[Json] = [
    {"kind": "self", "name": "medoteh", "version": "1.2.3", "license": "Apache-2.0", "standard": False},
    {"kind": "library", "name": "sample-library", "version": "4.5.6", "license": "MIT", "standard": True},
    {"kind": "bundled", "name": "unknown-part", "version": None, "license": None, "standard": False},
    {
        "kind": "system",
        "name": "libsample-with-a-very-long-name-1.0t64",
        "version": "1:2.41.5-0+deb13u1+really2.41.5-0+deb13u1",
        "license": "、".join(f"BSD-{index}-clause and GPL-{index}+ with Bison exception" for index in range(9)),
        "standard": False,
    },
]


def license_summary(index: int) -> Json:
    """ライセンスの一覧の 1 件を作る。"""
    return {"id": index + 1, **{key: LICENSES[index][key] for key in ("kind", "name", "version", "license")}}


@app.get("/api/v1/licenses")
def list_licenses() -> Json:
    """ライセンスの一覧を返す。"""
    return {"licenses": [license_summary(index) for index in range(len(LICENSES))]}


@app.get("/api/v1/licenses/{license_id}", response_model=None)
def get_license(license_id: int) -> Json | JSONResponse:
    """ライセンスの文を返す。文のないものも 1 件入れる。"""
    if not 0 < license_id <= len(LICENSES):
        return failure(404, "not_found")
    item = LICENSES[license_id - 1]
    body = f"{item['name']} の文\n\n  1. " + "https://example.com/" + "a" * 200
    return {
        **license_summary(license_id - 1),
        "url": None if item["kind"] == "self" else "https://example.com/source",
        "isStandardText": item["standard"],
        "texts": [] if item["license"] is None else [{"title": "LICENSE", "body": body}],
    }


@app.get("/api/v1/server-status")
def get_server_status() -> Json:
    """証明書の状態を返す。"""
    return {"certificate": state.certificate, "expiresAt": NOW, "warnings": []}


@app.get("/api/v1/users")
def list_users() -> Json:
    """アカウントの一覧を返す。"""
    return {"users": state.users, "recoveryCodeRequired": state.recovery_code_required}


@app.post("/api/v1/users")
def create_user(body: Json = Body()) -> Response:
    """アカウントを足す。"""
    if any(user["loginName"] == body["loginName"] for user in state.users):
        return failure(409, "login_name_taken")
    state.users.append(new_user(len(state.users) + 1, body["loginName"]))
    return no_content()


@app.patch("/api/v1/users/{user_id}")
def update_user(user_id: int, body: Json = Body()) -> Response:
    """一覧に出る状態を変える。パスワードは覚えない。"""
    user = state.users[user_id - 1]
    for key in ("disabled", "isAdmin"):
        user[key] = body.get(key, user[key])
    if "unlock" in body:
        user["locked"] = False
    if "restore" in body:
        user["purgeAt"] = None
    if "removeTotp" in body:
        user["totpEnabled"] = False
    return no_content()


@app.delete("/api/v1/users/{user_id}")
def delete_user(user_id: int) -> Response:
    """削除の予定日を付ける。"""
    state.users[user_id - 1]["purgeAt"] = "2026-05-01T00:00:00.000Z"
    return no_content()


@app.get("/api/v1/choices")
def get_choices() -> Json:
    """入力の候補を、自分の記録から作って返す。"""
    return choices_of(None)


def choices_of(owner: int | None) -> Json:
    """1 人の記録で使われた、病気・症状、病院、薬局の名前を返す。"""
    records = [visible(record) for record in records_of(owner)]
    shops = [medication["shop"] for record in records for medication in record["medications"]]
    names = {
        "conditions": [name for record in records for name in record.get("conditions", [])],
        "hospitals": [record["hospital"] for record in records],
        "pharmacies": [*(record["pharmacy"] for record in records), *shops],
    }
    return {kind: sorted({name for name in found if name}) for kind, found in names.items()}


def find_unit(reference: Json) -> Json | None:
    """単位を、コードか名前で探す。"""
    key = "name" if reference.get("code") is None else "code"
    return next((unit for unit in state.units if unit[key] == reference[key]), None)


@app.get("/api/v1/units")
def list_units() -> Json:
    """選べる単位を返す。"""
    return {"units": state.units}


@app.post("/api/v1/units", status_code=201, response_model=None)
def create_unit(body: Json = Body()) -> Json | JSONResponse:
    """自分の単位を足す。"""
    if body["name"] == "錠" or find_unit(body):
        return failure(409, "unit_name_taken")
    unit = {**body, "code": None, "id": state.next_unit_id, "group": "own"}
    state.next_unit_id += 1
    state.units.append(unit)
    return unit


@app.put("/api/v1/units/{unit_id}")
def update_unit(unit_id: int, body: Json = Body()) -> Response:
    """自分の単位を変える。登録済みの薬の表示は変えない。"""
    unit = next(item for item in state.units if item["id"] == unit_id)
    if find_unit(body) not in (None, unit):
        return failure(409, "unit_name_taken")
    unit.update(body)
    return no_content()


@app.delete("/api/v1/units/{unit_id}")
def delete_unit(unit_id: int) -> Response:
    """自分の単位を消す。"""
    unit = next(item for item in state.units if item["id"] == unit_id)
    if any(item["unit"]["name"] == unit["name"] for record in state.prescriptions for item in record["medications"]):
        return failure(409, "unit_in_use")
    state.units.remove(unit)
    return no_content()


def present_dosage(dosage: Json | None) -> Json | None:
    """用法が使う自分の時刻に、名前とアイコンを付ける。"""
    if dosage is None or dosage["kind"] == "as_needed":
        return dosage
    timings = {item["id"]: {key: item[key] for key in ("id", "name", "icon")} for item in state.timings}
    doses = [{**dose, "timing": dose["timing"] and timings[dose["timing"]["id"]]} for dose in dosage["doses"]]
    return {**dosage, "doses": doses}


@app.get("/api/v1/dosage-presets")
def list_dosage_presets() -> Json:
    """保存した用法を返す。"""
    return {"presets": state.dosage_presets}


@app.post("/api/v1/dosage-presets", status_code=201, response_model=None)
def create_dosage_preset(body: Json = Body()) -> Json | JSONResponse:
    """用法を保存する。"""
    if any(item["name"] == body["name"] for item in state.dosage_presets):
        return failure(409, "dosage_name_taken")
    preset = {**body, "id": state.next_preset_id, "dosage": present_dosage(body["dosage"])}
    state.next_preset_id += 1
    state.dosage_presets.append(preset)
    return preset


@app.put("/api/v1/dosage-presets/{preset_id}")
def update_dosage_preset(preset_id: int, body: Json = Body()) -> Response:
    """保存した用法を変える。"""
    preset = next(item for item in state.dosage_presets if item["id"] == preset_id)
    preset.update({**body, "dosage": present_dosage(body["dosage"])})
    return no_content()


@app.delete("/api/v1/dosage-presets/{preset_id}")
def delete_dosage_preset(preset_id: int) -> Response:
    """保存した用法を消す。"""
    state.dosage_presets = [item for item in state.dosage_presets if item["id"] != preset_id]
    return no_content()


def make_stock(amount: str, dosage: Json | None, first_dose_at: str | None) -> Json:
    """残量を作る。飲む回の計算は本物の仕事なので、決まった値を返す。"""
    automatic = bool(dosage) and dosage["kind"] == "scheduled"
    next_dose = first_dose_at or NOW if automatic else None
    return {
        "amount": amount,
        "manualAmount": amount if automatic and state.stock_settings["manual"] else None,
        "automatic": automatic,
        "daysLeft": 7 if automatic else None,
        "nextDoseAt": next_dose,
        "untaken": [],
        "waiting": [],
    }


def new_stock(medication: Json) -> Json | None:
    """登録した薬の残量を作る。数えないものと、総量の分からないものでは None にする。"""
    tracking, total = medication["tracking"], medication["totalOverride"]
    if not medication["acquired"] or tracking is None or total is None:
        return None
    return make_stock(total, medication["dosage"], tracking["firstDoseAt"])


def to_record(record_id: int, body: Json, before: Json | None = None) -> Json:
    """入力を、応答の形に直す。

    総量の計算は本物の仕事なので、直接入力された値だけを返す。

    Args:
        record_id: 記録の ID。
        body: 入力。
        before: 直す前の記録。数えている残量と、入力で省略された項目を引き継ぐ。
    """
    current = before["medications"] if before else []
    payments = before["payments"] if before else {"hospitalYen": None, "pharmacyYen": None}
    empty: Json = {"conditions": [], "note": ""}
    medications = []
    for medication in body["medications"]:
        medication_id = medication["id"]
        if medication_id is None:
            medication_id = state.next_medication_id
            state.next_medication_id += 1
        unit = find_unit(medication["unit"])
        icon = unit["icon"] if unit else "tablet"
        old = next((item for item in current if item["id"] == medication_id), None)
        added = {
            "stock": old["stock"] if old and old["stock"] else new_stock(medication),
            "stopped": old["stopped"] if old else None,
            "fixedTimeZone": old["fixedTimeZone"] if old else None,
            # 足した薬かは、直す前の記録があるかで決まる。
            "added": old["added"] if old else before is not None,
            "paidYen": medication.get("paidYen", old["paidYen"] if old else None),
            "totalAmount": medication["totalOverride"],
            "unit": {**medication["unit"], "icon": icon},
            "dosage": present_dosage(medication["dosage"]),
        }
        copied = {key: value for key, value in medication.items() if key != "tracking"}
        medications.append({**copied, "id": medication_id, **added})
    paid = [
        body.get("hospitalPaidYen", payments["hospitalYen"]),
        body.get("pharmacyPaidYen", payments["pharmacyYen"]),
        *(item["paidYen"] for item in medications),
    ]
    purchases = [item["purchasedOn"] for item in medications if item["purchasedOn"]]
    entered = [value for value in paid if value is not None]
    copied = ("kind", "visitedOn", "dispensedOn", "hospital", "pharmacy")
    return {
        "id": record_id,
        "owner": before["owner"] if before else None,
        "can": before["can"] if before else allowed(SHARE_ITEMS, deletable=True),
        **{key: body[key] for key in copied},
        **{key: body.get(key, before[key] if before else value) for key, value in empty.items()},
        "recordedOn": body["dispensedOn"] or body["visitedOn"] or max(purchases, default=None),
        "medications": medications,
        "payments": {
            "hospitalYen": paid[0],
            "pharmacyYen": paid[1],
            "totalYen": sum(entered) if entered else None,
        },
        "hasOriginal": False,
    }


@app.get("/api/v1/prescriptions")
def list_prescriptions() -> Json:
    """自分の記録を、登録の新しい順に返す。"""
    return {"prescriptions": records_of(None)}


def visible(record: Json) -> Json:
    """共有された記録から、見せない項目を除く。自分の記録は、そのまま返す。"""
    if record["owner"] is None:
        return record
    items = state.shared_items[record["owner"]]
    groups = {"schedule": ["stopped", "fixedTimeZone"], "stock": ["stock"], "payments": ["paidYen"]}
    hidden = [name for item, names in groups.items() if item not in items for name in names]
    absent = {"hasOriginal", *({"conditions", "payments", "note"} - set(items))}
    medications = [
        {key: value for key, value in medication.items() if key not in hidden} for medication in record["medications"]
    ]
    return {**{key: value for key, value in record.items() if key not in absent}, "medications": medications}


def records_of(owner: int | None) -> list[Json]:
    """持ち主の記録を、登録の新しい順に返す。自分の記録では、持ち主を None とする。"""
    return [item for item in state.prescriptions[::-1] if item["id"] not in state.trashed and item["owner"] == owner]


@app.post("/api/v1/prescriptions", status_code=201)
def create_prescription(body: Json = Body()) -> Json:
    """記録を足す。"""
    record = to_record(len(state.prescriptions) + 1, body)
    state.prescriptions.append(record)
    return record


@app.post("/api/v1/code-readings", response_model=None)
def read_codes(body: Json = Body()) -> Json | JSONResponse:
    """QR の中身を読んだことにする。解析は本物の仕事なので、テストが決めた記録を返す。"""
    state.received_codes = body["codes"]
    contents = [base64.b64decode(code) for code in state.received_codes]
    contents = [content for content in contents if content.startswith(b"JAHISTC")]
    if not state.code_records or not contents:
        return failure(400, "unknown_code")
    # 分かれた QR だけは、揃うまでの画面を試せるように、組の ID、分割数、番号（レコード 911）を見る。
    parts = [part.groups() for content in contents if (part := re.search(rb"911,(\d+),(\d+),(\d+)", content))]
    if parts:
        read = sorted(int(number) for _, _, number in parts)
        if len({key for key, _, _ in parts}) > 1 or len(parts) < len(contents):
            return failure(400, "mixed_codes")
        if len(read) < int(parts[0][1]):
            return {"records": [], "progress": {"total": int(parts[0][1]), "read": read}}
    return {"records": state.code_records, "progress": None}


@app.post("/api/v1/code-imports", status_code=201, response_model=None)
def import_code(body: Json = Body()) -> Json | JSONResponse:
    """QR から読んだ記録を登録し、登録済みにする。"""
    chosen = state.code_records[body["record"]]
    if chosen["registered"]:
        return failure(409, "already_imported")
    record = create_prescription(body["prescription"])
    record["hasOriginal"] = True
    chosen["registered"] = {"id": record["id"], "trashed": False}
    return record


@app.get("/api/v1/prescriptions/{record_id}/original", response_model=None)
def get_original(record_id: int) -> Json | JSONResponse:
    """記録の QR の原文を返す。"""
    record = get_prescription(record_id)
    if isinstance(record, JSONResponse) or not record["hasOriginal"]:
        return failure(404, "not_found")
    return state.original


@app.get("/api/v1/prescriptions/{record_id}", response_model=None)
def get_prescription(record_id: int) -> Json | JSONResponse:
    """記録を 1 件返す。"""
    if record_id > len(state.prescriptions) or record_id in state.trashed:
        return failure(404, "not_found")
    return visible(state.prescriptions[record_id - 1])


@app.put("/api/v1/prescriptions/{record_id}")
def update_prescription(record_id: int, body: Json = Body()) -> Json:
    """記録を置き換える。"""
    before = state.prescriptions[record_id - 1]
    record = {**to_record(record_id, body, before), "hasOriginal": before["hasOriginal"]}
    state.prescriptions[record_id - 1] = record
    return visible(record)


@app.delete("/api/v1/prescriptions/{record_id}")
def trash_prescription(record_id: int) -> Response:
    """記録をごみ箱に入れる。"""
    state.trashed.add(record_id)
    return no_content()


@app.get("/api/v1/trash")
def list_trash() -> Json:
    """ごみ箱の記録を返す。"""
    copied = ("id", "kind", "recordedOn", "hospital")
    return {
        "records": [
            {
                **{key: record[key] for key in copied},
                "medications": [medication["name"] for medication in record["medications"]],
                "purgeAt": "2026-05-01T00:00:00.000Z",
            }
            for record in state.prescriptions
            if record["id"] in state.trashed - state.purged
        ]
    }


@app.post("/api/v1/trash/{record_id}/restoration")
def restore_prescription(record_id: int) -> Response:
    """ごみ箱から戻す。"""
    state.trashed.discard(record_id)
    return no_content()


@app.delete("/api/v1/trash/{record_id}")
def purge_prescription(record_id: int) -> Response:
    """完全に消したことにする。"""
    if not state.verified:
        return failure(403, "reauthentication_required")
    state.purged.add(record_id)
    return no_content()


def slot_at(at: str) -> str:
    """決まった時刻の回の鍵。今日の回でなければ空文字。"""
    return next((f"slot:{slot}" for slot, time in SLOT_TIMES.items() if time == at), "")


def key_of(dose: Json) -> str:
    """用法の中のどの回かを表す鍵。"""
    return f"slot:{dose['slot']}" if dose["slot"] else f"timing:{dose['timing']['id']}"


def taking(medication: Json, key: str) -> Json:
    """「飲んだ」を押せるかと、その記録を作る。"""
    manual = state.stock_settings["manual"]
    if any(slot_at(one["at"]) == key for one in medication["stock"]["waiting"]):
        return {"takable": manual, "waiting": True, "taken": None, "skipped": None}
    return {"waiting": False, **recorded(medication, key, manual)}


def recorded(medication: Json, key: str, manual: bool) -> Json:
    """答えを待っていない回の、「飲んだ」を押せるかと、その記録を作る。"""
    dose = next((d for d in state.doses if d["medication_id"] == medication["id"] and d.get("key") == key), None)
    if dose and dose.get("skipped"):
        return {"takable": False, "taken": None, "skipped": {"id": dose["id"], "cancellable": True}}
    if not manual:
        return {"takable": False, "taken": None, "skipped": None}
    taken = dose and {"id": dose["id"], "at": dose["at"], "cancellable": True}
    return {"takable": taken is None, "taken": taken, "skipped": None}


def today_doses(medication: Json, shown: Json) -> list[Json]:
    """今日の回を作る。飲む回の計算は本物の仕事なので、時間帯ごとに決まった時刻とする。"""
    dosage = medication["dosage"]
    return [
        {
            "medication": shown,
            "key": key_of(dose),
            "at": SLOT_TIMES.get(dose["slot"], SLOT_TIMES["noon"]),
            "slot": dose["slot"],
            "relation": dosage["mealRelation"] if dose["slot"] in ("morning", "noon", "evening") else None,
            "timing": dose["timing"] and {key: dose["timing"][key] for key in ("name", "icon")},
            "amount": dose["amount"],
            **taking(medication, key_of(dose)),
        }
        for dose in dosage["doses"]
    ]


def is_as_needed(medication: Json) -> bool:
    """頓服の薬か。"""
    dosage = medication["dosage"]
    return dosage["kind"] == "as_needed" if dosage else medication["dosageForm"] == "as_needed"


def make_intake(medication: Json) -> Json:
    """頓服の、今日の記録を作る。"""
    taken = [dose for dose in state.doses if dose["medication_id"] == medication["id"]]
    dosage = medication["dosage"]
    return {
        "amount": dosage["amount"] if dosage else medication["doseAmount"],
        "lastTakenAt": taken[-1]["at"] if taken else None,
        "taken": [{**{key: dose[key] for key in ("id", "at", "amount")}, "cancellable": True} for dose in taken],
    }


@app.get("/api/v1/today")
def get_today() -> Json:
    """自分が今日飲む薬を返す。"""
    return today_of(None)


def allowed(items: Sequence[str], *, deletable: bool = False) -> Json:
    """編集できる項目から、記録でできることを作る。"""
    return {"edit": list(items), "manage": {"content", "schedule", "stock"} <= set(items), "delete": deletable}


def today_of(owner: int | None) -> Json:
    """残量を数えている薬を、時刻のあるものと、ないものに分けて返す。"""
    doses, unscheduled, differences, close_doses = [], [], [], []
    for record in records_of(owner)[::-1]:
        manageable = "schedule" in record["can"]["edit"]
        items = ["schedule", "stock"] if owner is None else state.shared_items[owner]
        for medication in record["medications"] if "schedule" in items else []:
            stock, dosage = medication["stock"], medication["dosage"]
            shown = {
                **{key: medication[key] for key in ("id", "name", "unit", "usage")},
                "prescriptionId": record["id"],
                "manageable": manageable,
                "countable": "stock" in record["can"]["edit"],
            }
            if manageable and stock and stock["untaken"]:
                differences.append({"medication": shown, "stock": stock})
            if medication["stopped"]:
                continue
            if manageable and stock and stock["waiting"]:
                close_doses.append({"medication": shown, "stock": stock})
            if stock and dosage and dosage["kind"] == "scheduled":
                doses += today_doses(medication, shown)
            elif stock:
                intake = make_intake(medication) if is_as_needed(medication) else None
                item = {"medication": shown, "dosage": dosage, "intake": intake}
                unscheduled.append({**item, "stock": stock} if "stock" in items else item)
    return {
        "day": TODAY,
        "doses": sorted(doses, key=lambda item: item["at"]),
        "unscheduled": unscheduled,
        "timesMoved": state.times_moved and owner is None,
        "differences": differences,
        "closeDoses": close_doses,
    }


def find_medication(medication_id: int) -> Json | None:
    """薬を ID で探す。"""
    medications = (item for record in state.prescriptions for item in record["medications"])
    return next((item for item in medications if item["id"] == medication_id), None)


@app.put("/api/v1/medications/{medication_id}/acquisition", response_model=None)
def set_acquired(medication_id: int, body: Json = Body()) -> Json | JSONResponse:
    """薬の購入の状態を変える。"""
    medication = find_medication(medication_id)
    if medication is None:
        return failure(404, "not_found")
    tracking = {"tracking": {"firstDoseAt": None}}
    medication["acquired"] = body["acquired"]
    medication["stock"] = new_stock({**medication, **tracking})
    medication["stopped"] = None
    return {"acquired": body["acquired"]}


@app.put("/api/v1/medications/{medication_id}/stock")
def set_stock(medication_id: int, body: Json = Body()) -> Response:
    """今の残量から数え始める。"""
    medication = find_medication(medication_id)
    if medication is None:
        return failure(404, "not_found")
    medication["stock"] = make_stock(body["amount"], medication["dosage"], body["firstDoseAt"])
    return no_content()


def change_status(medication: Json, body: Json, together: bool) -> None:
    """服用をやめるか、再開する。やめている間は、次の回もない。"""
    stock = medication["stock"]
    if body["status"] == "taking":
        medication["stopped"] = None
        stock["nextDoseAt"] = NOW if stock["automatic"] else None
        stock["untaken"] = state.hidden_untaken.pop(medication["id"], [])
        return
    target = state.prescriptions[body["switchedTo"] - 1] if body["switchedTo"] else None
    shown = target and {
        **{key: target[key] for key in ("id", "recordedOn")},
        "medications": [item["name"] for item in target["medications"]],
    }
    medication["stopped"] = {"at": NOW, "reason": body["reason"], "switchedTo": shown, "together": together}
    stock["nextDoseAt"] = None
    # 押し忘れた回は、再開するまで見せない。
    state.hidden_untaken.setdefault(medication["id"], []).extend(stock["untaken"])
    stock["untaken"] = []


@app.put("/api/v1/medications/{medication_id}/status")
def set_medication_status(medication_id: int, body: Json = Body()) -> Response:
    """薬の服用をやめるか、再開する。"""
    medication = find_medication(medication_id)
    if medication is None:
        return failure(404, "not_found")
    change_status(medication, body, together=False)
    return no_content()


def is_taking(medication: Json) -> bool:
    """今飲んでいる薬か。"""
    return bool(medication["stock"]) and float(medication["stock"]["amount"]) > 0 and not medication["stopped"]


@app.put("/api/v1/medications/{medication_id}/time-zone")
def fix_time_zone(medication_id: int, body: Json = Body()) -> Response:
    """元の場所の時刻のまま飲むかを覚える。次の回の計算は、本物の仕事なので行わない。"""
    medication = find_medication(medication_id)
    if medication is None:
        return failure(404, "not_found")
    medication["fixedTimeZone"] = body["timeZone"]
    return no_content()


@app.put("/api/v1/prescriptions/{record_id}/status")
def set_prescription_status(record_id: int, body: Json = Body()) -> Response:
    """飲んでいる薬をまとめてやめるか、まとめてやめた薬を再開する。"""
    if record_id > len(state.prescriptions):
        return failure(404, "not_found")
    stopping = body["status"] == "stopped"
    for medication in state.prescriptions[record_id - 1]["medications"]:
        stopped = medication["stopped"]
        if is_taking(medication) if stopping else stopped and stopped["together"]:
            change_status(medication, body, together=True)
    return no_content()


@app.get("/api/v1/prescriptions/{record_id}/overlaps", response_model=None)
def list_overlaps(record_id: int) -> Json | JSONResponse:
    """ほかの記録で、今も飲んでいる同じ名前の薬を返す。"""
    if record_id > len(state.prescriptions):
        return failure(404, "not_found")
    names = {one["name"] for one in state.prescriptions[record_id - 1]["medications"] if is_taking(one)}
    copied = ("recordedOn", "hospital")
    return {
        "medications": [
            {**{key: medication[key] for key in ("id", "name")}, "prescriptionId": record["id"]}
            | {key: record[key] for key in copied}
            for record in state.prescriptions[::-1]
            if record["id"] != record_id and record["id"] not in state.trashed
            for medication in record["medications"]
            if is_taking(medication) and medication["name"] in names
        ]
    }


def change_stock(medication: Json, amount: float, name: str = "amount") -> None:
    """残量を増減させる。`name` は、自動の残量か、手動の残量（`manualAmount`）。"""
    medication["stock"][name] = f"{float(medication['stock'][name]) + amount:g}"


def add_dose(medication_id: int, amount: str, **extra: Any) -> None:
    """「飲んだ」を、決まった時刻で記録する。"""
    state.doses.append({"id": state.next_dose_id, "medication_id": medication_id, "at": NOW, "amount": amount, **extra})
    state.next_dose_id += 1


@app.post("/api/v1/doses")
def take_doses(body: Json = Body()) -> Response:
    """予定された回を飲んだことを記録する。"""
    if not state.stock_settings["manual"]:
        return failure(409, "dose_not_takable")
    for item in body["doses"]:
        medication = find_medication(item["medicationId"])
        dose = next(dose for dose in medication["dosage"]["doses"] if key_of(dose) == item["key"])
        medication["stock"]["waiting"] = [one for one in medication["stock"]["waiting"] if one["at"] != item["at"]]
        missed = next((one for one in medication["stock"]["untaken"] if one["at"] == item["at"]), None)
        if missed:
            medication["stock"]["untaken"].remove(missed)
        add_dose(medication["id"], dose["amount"], key=item["key"], missed=missed)
        change_stock(medication, -float(dose["amount"]), "manualAmount")
    return no_content()


@app.put("/api/v1/medications/{medication_id}/doses")
def answer_doses(medication_id: int, body: Json = Body()) -> Response:
    """押し忘れた回に、飲んだかどうかを答える。"""
    medication = find_medication(medication_id)
    if medication is None:
        return failure(404, "not_found")
    untaken = medication["stock"]["untaken"]
    answered = [one for one in untaken if one["id"] in body["doses"]]
    if len(answered) < len(body["doses"]):
        return failure(409, "dose_not_takable")
    skipped = body["answer"] == "skipped"
    for missed in answered:
        untaken.remove(missed)
        # 時刻が今日の回と同じなら、「今日」にも答えが出る。
        add_dose(medication_id, missed["amount"], key=slot_at(missed["at"]), missed=missed, skipped=skipped)
        amount = float(missed["amount"])
        change_stock(medication, *((amount, "amount") if skipped else (-amount, "manualAmount")))
    return no_content()


@app.post("/api/v1/medications/{medication_id}/doses")
def take_dose(medication_id: int, body: Json = Body()) -> Response:
    """頓服を飲んだことを、決まった時刻で記録する。"""
    medication = find_medication(medication_id)
    if medication is None:
        return failure(404, "not_found")
    add_dose(medication_id, body["amount"])
    change_stock(medication, -float(body["amount"]))
    return no_content()


@app.put("/api/v1/doses/{dose_id}")
def answer_waiting_dose(dose_id: int, body: Json = Body()) -> Response:
    """前の回と近すぎる回を、飲むかどうかに答える。飲むなら、時刻を過ぎたものとして残量を減らす。"""
    medications = [item for record in state.prescriptions for item in record["medications"] if item["stock"]]
    found = ((item, one) for item in medications for one in item["stock"]["waiting"] if one["id"] == dose_id)
    medication, waiting = next(found, (None, None))
    if medication is None:
        return failure(404, "not_found")
    medication["stock"]["waiting"].remove(waiting)
    if body["answer"] == "skip":
        add_dose(medication["id"], waiting["amount"], key=slot_at(waiting["at"]), held=waiting, skipped=True)
        return no_content()
    change_stock(medication, -float(waiting["amount"]))
    if medication["stock"]["manualAmount"] is not None:
        add_dose(medication["id"], waiting["amount"], key=slot_at(waiting["at"]))
        change_stock(medication, -float(waiting["amount"]), "manualAmount")
    return no_content()


@app.delete("/api/v1/doses/{dose_id}")
def cancel_dose(dose_id: int) -> Response:
    """「飲んだ」か「飲まなかった」の記録を取り消し、残量を戻す。"""
    dose = next((item for item in state.doses if item["id"] == dose_id), None)
    if dose is None:
        return failure(404, "not_found")
    state.doses.remove(dose)
    medication = find_medication(dose["medication_id"])
    if dose.get("held"):
        medication["stock"]["waiting"].append(dose["held"])
        return no_content()
    if dose.get("missed"):
        medication["stock"]["untaken"].append(dose["missed"])
    if dose.get("skipped"):
        change_stock(medication, -float(dose["amount"]))
    else:
        change_stock(medication, float(dose["amount"]), "manualAmount" if "key" in dose else "amount")
    return no_content()


@app.get("/api/v1/shares")
def list_shares() -> Json:
    """自分が作った共有と、範囲に選べるものを返す。"""
    conditions = [{"id": 1, "name": "花粉症"}, {"id": 2, "name": "頭痛"}]
    places = [{"id": 1, "kind": "hospital", "name": "見本病院"}, {"id": 2, "kind": "pharmacy", "name": "見本薬局"}]
    return {"shares": state.shares, "choices": {"conditions": conditions, "institutions": places}}


@app.post("/api/v1/shares")
def create_share(body: Json = Body()) -> Response:
    """共有を足す。`unknown` という名前の利用者だけは、いないものとする。"""
    if not state.verified:
        return failure(403, "reauthentication_required")
    if body["loginName"] == "unknown":
        return failure(404, "share_user_not_found")
    state.shares.append({"id": state.next_share_id, "expired": False, **body})
    state.next_share_id += 1
    return no_content()


@app.put("/api/v1/shares/{share_id}")
def update_share(share_id: int, body: Json = Body()) -> Response:
    """共有の内容を変える。"""
    share = next((item for item in state.shares if item["id"] == share_id), None)
    if share is None:
        return failure(404, "not_found")
    share.update(body)
    return no_content()


@app.delete("/api/v1/shares/{share_id}")
def delete_share(share_id: int) -> Response:
    """共有をやめる。"""
    state.shares = [item for item in state.shares if item["id"] != share_id]
    return no_content()


def find_handbook(owner_id: int) -> Json | None:
    """受けた共有の持ち主を探す。"""
    return next((item for item in state.handbooks if item["id"] == owner_id), None)


@app.get("/api/v1/handbooks")
def list_handbooks() -> Json:
    """共有を受けた手帳と、止まった薬の知らせを返す。"""
    return {"handbooks": state.handbooks, "mailStops": state.mail_stops}


@app.put("/api/v1/handbooks/{owner_id}/mail")
def set_handbook_mail(owner_id: int, body: Json = Body()) -> Response:
    """受けた共有 1 件の、薬の知らせを ON か OFF にする。"""
    handbook = find_handbook(owner_id)
    mail = next((one for one in handbook["mails"] if one["id"] == body["share"]), None) if handbook else None
    if handbook is None or mail is None:
        return failure(404, "not_found")
    if body["enabled"] and not mail["allowed"]:
        return failure(403, "forbidden")
    mail["enabled"] = body["enabled"]
    return no_content()


@app.delete("/api/v1/mail-stops/{stop_id}")
def dismiss_mail_stop(stop_id: int) -> Response:
    """薬の知らせが止まったことを、確かめたものとして消す。"""
    state.mail_stops = [one for one in state.mail_stops if one["id"] != stop_id]
    return no_content()


@app.put("/api/v1/handbooks/{owner_id}")
def rename_handbook(owner_id: int, body: Json = Body()) -> Response:
    """持ち主に表示名を付ける。"""
    handbook = find_handbook(owner_id)
    if handbook is None:
        return failure(404, "not_found")
    handbook["name"] = body["name"]
    return no_content()


@app.delete("/api/v1/handbooks/{owner_id}")
def leave_handbook(owner_id: int) -> Response:
    """受けた共有を外す。"""
    state.handbooks = [item for item in state.handbooks if item["id"] != owner_id]
    return no_content()


@app.get("/api/v1/handbooks/{owner_id}/prescriptions", response_model=None)
def list_shared_prescriptions(owner_id: int) -> Json | JSONResponse:
    """共有された記録を返す。"""
    if find_handbook(owner_id) is None:
        return failure(404, "not_found")
    return {"prescriptions": [visible(record) for record in records_of(owner_id)]}


@app.post("/api/v1/handbooks/{owner_id}/prescriptions", status_code=201, response_model=None)
def create_shared_prescription(owner_id: int, body: Json = Body()) -> Json | JSONResponse:
    """ほかの人の手帳に、記録を足す。"""
    handbook = find_handbook(owner_id)
    if handbook is None or handbook["newRecord"] is None:
        return failure(403 if handbook else 404, "forbidden" if handbook else "not_found")
    record = create_prescription(body)
    record.update(owner=owner_id, can=state.shared_can[owner_id])
    return visible(record)


@app.get("/api/v1/handbooks/{owner_id}/choices", response_model=None)
def get_shared_choices(owner_id: int) -> Json | JSONResponse:
    """見える記録に出てくる名前だけを、候補として返す。"""
    return choices_of(owner_id) if find_handbook(owner_id) else failure(404, "not_found")


@app.get("/api/v1/handbooks/{owner_id}/timings", response_model=None)
def get_shared_timings(owner_id: int) -> Json | JSONResponse:
    """持ち主の時刻を返す。自分の時刻と見分けられるように、`shared_times` で変えられる。"""
    if find_handbook(owner_id) is None:
        return failure(404, "not_found")
    settings = state.timing_settings
    times = {**settings["times"], **state.shared_times}
    return {"settings": {**settings, "times": times}, "own": []}


@app.get("/api/v1/handbooks/{owner_id}/today", response_model=None)
def get_shared_today(owner_id: int) -> Json | JSONResponse:
    """ほかの人が今日飲む薬を返す。"""
    return today_of(owner_id) if find_handbook(owner_id) else failure(404, "not_found")


@app.post("/__test__/handbook")
def make_handbook(body: Json = Body()) -> Response:
    """今ある自分の記録を、ほかの人から共有されたものに変える。

    Args:
        body: 持ち主（`handbook`）と、見せる項目（`items`）。編集を許す項目（`edit`）と削除の許可（`deletable`）は省略できる。
    """
    owner = body["handbook"]["id"]
    state.shared_items[owner] = body["items"]
    can = state.shared_can[owner] = allowed(body.get("edit", []), deletable=body.get("deletable", False))
    for record in records_of(None):
        record.update(owner=owner, can=can)
    state.handbooks.append(body["handbook"])
    return no_content()


@app.post("/__test__/reset")
def reset() -> Response:
    """状態を初期値に戻す。各テストの前に呼ぶ。"""
    global state
    state = State()
    return no_content()


@app.get("/__test__/codes")
def get_received_codes() -> list[str]:
    """画面から最後に受け取った QR の中身を返す。"""
    return state.received_codes


@app.post("/__test__/linked-codes")
def make_linked_codes(body: Json = Body()) -> list[str]:
    """コード連結機能で分かれた QR の画像（PNG の Base64）を作る。画面側の部品では作れないので、ここで作る。

    Args:
        body: 中身（`content`、Base64）と、分ける数（`count`）。
    """
    content = base64.b64decode(body["content"])
    images = []
    for code in segno.make_sequence(content, symbol_count=body["count"], mode="byte", error="l", boost_error=False):
        image = io.BytesIO()
        code.save(image, kind="png", scale=6, border=4)
        images.append(base64.b64encode(image.getvalue()).decode())
    return images


@app.post("/__test__/untaken")
def add_untaken(body: Json = Body()) -> Response:
    """押し忘れた回を足し、自動の残量だけを減らす。待つ時間の計算は、本物の仕事なので行わない。

    Args:
        body: 薬の ID（`medicationId`）と、足す回の時点（`at`）と量（`amount`）の一覧（`doses`）。
    """
    medication = find_medication(body["medicationId"])
    for dose in body["doses"]:
        medication["stock"]["untaken"].append({"id": state.next_dose_id, **dose})
        state.next_dose_id += 1
        change_stock(medication, -float(dose["amount"]))
    return no_content()


@app.post("/__test__/waiting")
def add_waiting(body: Json = Body()) -> Response:
    """前の回と近すぎて、飲むかの答えを待つ回を足す。近すぎるかの計算は、本物の仕事なので行わない。

    Args:
        body: 薬の ID（`medicationId`）と、足す回の時点（`at`）、前の回の時点（`previousAt`）、量（`amount`）の一覧（`doses`）。
    """
    medication = find_medication(body["medicationId"])
    for dose in body["doses"]:
        medication["stock"]["waiting"].append({"id": state.next_dose_id, **dose})
        state.next_dose_id += 1
    return no_content()


@app.patch("/__test__/state")
def patch_state(body: Json = Body()) -> Response:
    """状態の一部を、直接書き換える。

    Args:
        body: `State` の項目名と、新しい値。
    """
    for key, value in body.items():
        setattr(state, key, value)
    return no_content()
