"""ログイン、アカウントの管理、それらを破ろうとする操作のテスト。

S- で始まる番号は docs/architecture/security-model.md のもの。
"""

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

import pytest

from conftest import (
    ADMIN,
    INITIAL_PASSWORD,
    MEMBER_PASSWORD,
    Container,
    Server,
    ago,
    connect,
    docker,
    log_in,
    set_up,
)
from data import prescription, scheduled, totp
from test_passkeys import register, visit


def error_of(response) -> str:
    """失敗の種類を取り出す。"""
    return response.json()["error"]["code"]


def test_setup_works_only_once(server: Server) -> None:
    """管理者がいれば、もう初期設定はできない（S-16）。"""
    api = server.connect()
    # 版は攻撃の手がかりになるので、ログインするまで見せない。
    assert api("get", "/session").json() == {"state": "anonymous", "user": None, "version": None}
    assert server.admin("get", "/session").json()["version"]
    response = api("post", "/setup", {"code": "x", "loginName": "other", "password": MEMBER_PASSWORD})
    assert error_of(response) == "already_set_up"


def test_session_cookie(server: Server) -> None:
    """Cookie をスクリプトから読ませない。HTTPS で届いたときだけ Secure を付ける。"""
    api = server.connect()
    cookie = api("post", "/session", ADMIN).headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "secure" not in cookie
    api.client.headers["x-forwarded-proto"] = "https"
    assert "secure" in api("post", "/session", ADMIN).headers["set-cookie"].lower()
    del api.client.headers["x-forwarded-proto"]
    api("delete", "/session")
    assert api("get", "/prescriptions").status_code == 401


def test_other_sites_cannot_operate(server: Server) -> None:
    """別のサイトからの操作を断る。プロキシが伝えた元のホスト名は正しく扱う（S-04）。"""
    api = server.connect()
    for origin in ("https://evil.test", "null", ""):
        api.client.headers["origin"] = origin
        assert error_of(api("post", "/session", ADMIN)) == "bad_origin"
    api.client.headers["origin"] = "https://medoteh.example"
    api.client.headers["x-forwarded-proto"] = "https"
    assert error_of(api("post", "/session", ADMIN)) == "bad_origin"
    api.client.headers["x-forwarded-host"] = "medoteh.example"
    assert api("post", "/session", ADMIN).status_code == 204


def test_old_short_password_must_be_changed(server: Server) -> None:
    """規則を厳しくする前の短いパスワードでは、ログインした後に変更を求める（S-06）。"""
    server.member("veteran")
    script = "import('/app/src/server/password.ts').then(async m => console.log(await m.hashPassword('old short')))"
    hashed = docker("exec", server.container.id, "node", "-e", script)
    server.container.sql("update users set password_hash = ? where login_name = ?", hashed, "veteran")
    api = server.connect()
    assert log_in(api, "veteran", "old short").status_code == 204
    assert error_of(api("get", "/prescriptions")) == "password_change_required"


@pytest.mark.parametrize(
    "password",
    [
        "short password",  # 14 文字
        "passwordpassword",
        "PASSWORDpassword",
        "aaaaaaaaaaaaaaaaaaa",
        "1234567890123456",
        "abcdefghijklmnopq",
        "weak-user is here",  # ログイン名を含む
        "ｗｅａｋ－ｕｓｅｒ　desu desu",  # 全角にしても同じ
    ],
)
def test_weak_passwords_are_rejected(server: Server, password: str) -> None:
    """推測されやすいパスワードを断る（S-06）。"""
    response = server.admin("post", "/users", {"loginName": "weak-user", "password": password})
    assert error_of(response) in ("weak_password", "invalid_request")


@pytest.mark.parametrize(
    "name",
    [
        "ADMIN",
        "ａｄｍｉｎ",
        "adm\u200bin",
        "a\u202edmin",
        "ad\nmin",
        "аdmin",
        "admin\u3164",
        "a  b",
        "",
        "ad\u00admin",
        "花子",
        "a b",
        "a'b",
    ],
)
def test_confusable_login_names_are_rejected(server: Server, name: str) -> None:
    """既存の名前と見分けにくいログイン名を作らせない（S-13）。"""
    response = server.admin("post", "/users", {"loginName": name, "password": INITIAL_PASSWORD})
    assert response.status_code in (400, 409)


def test_injection_strings_are_plain_text(server: Server) -> None:
    """SQL や HTML の記号を含む値を、ただの文字として扱う（S-01、S-02）。"""
    for index, name in enumerate(["' OR '1'='1", "x'; DROP TABLE users;--", '" OR ""="', "<script>alert(1)</script>"]):
        assert log_in(server.connect(), name, name).status_code == 403
        assert log_in(server.connect(), "admin", name).status_code == 403
        given = {"loginName": name, "password": INITIAL_PASSWORD}
        assert server.admin("post", "/users", given).status_code == 400
        api = server.member(f"injection-{index}")
        record = api("post", "/prescriptions", prescription(hospital=name, conditions=[name])).json()
        assert record["hospital"] == name and record["conditions"] == [name], index
    for value in ({"$ne": 1}, ["admin"], 1, None):
        assert server.connect()("post", "/session", {"loginName": value, "password": value}).status_code == 400


def test_login_names_from_older_versions_still_work(server: Server) -> None:
    """英数字に限る前に作った名前でも、ログインできる。"""
    server.member("renamed")
    server.container.sql(
        "update users set login_name = ?, login_key = ? where login_name = ?", "花子", "花子", "renamed"
    )
    assert log_in(server.connect(), "花子").status_code == 204


def test_login_name_ignores_case(server: Server) -> None:
    """登録した名前とは、大文字と小文字が違ってもログインできる。"""
    server.member("Hanako")
    assert log_in(server.connect(), "hANAKO").status_code == 204


def test_account_locks_after_ten_failures(server: Server) -> None:
    """10 回の失敗で停止する。接続元を変えても、同時に送っても避けられない（S-07）。"""
    member = server.member("target")
    with ThreadPoolExecutor(8) as pool:
        codes = list(pool.map(lambda _: error_of(log_in(server.connect(), "target", "wrong")), range(16)))
    assert set(codes) == {"wrong_credentials"}
    # 停止中は正しいパスワードでも入れない。停止していることも伝えない。
    assert error_of(log_in(server.connect(), "target")) == "wrong_credentials"
    assert server.find("target")["locked"] is True
    # すでにログインしている端末は使い続けられる。
    assert member("get", "/prescriptions").status_code == 200
    actions = [entry["action"] for entry in member("get", "/account/history").json()["entries"]]
    # 停止した後の試行は記録しないので、履歴を埋め尽くされない。
    assert actions.count("login_failed") == 10 and actions.count("locked") == 1

    assert server.admin("patch", "/users/{id}", {"unlock": True}, id=server.id_of("target")).status_code == 204
    assert log_in(server.connect(), "target").status_code == 204


def test_successful_login_resets_failures(server: Server) -> None:
    """成功したら数え直す。ときどき打ち間違えるだけでは停止しない。"""
    server.member("typist")
    for _ in range(2):
        for _ in range(9):
            log_in(server.connect(), "typist", "wrong")
        assert log_in(server.connect(), "typist").status_code == 204


def test_administrator_can_be_unlocked_on_server(server: Server) -> None:
    """停止した管理者を、サーバーのコマンドで解除できる。"""
    for _ in range(10):
        log_in(server.connect(), "admin", "wrong")
    assert log_in(server.connect(), "admin", ADMIN["password"]).status_code == 403
    docker("exec", server.container.id, "node", "src/server/cli/unlock.ts", "Admin")
    assert log_in(server.connect(), "admin", ADMIN["password"]).status_code == 204


def test_one_address_is_slowed_down(server: Server) -> None:
    """ログイン名を変えながら試しても、同じ接続元なら止める。ほかの接続元は止めない。"""
    api = server.connect()
    # プロキシより前に書かれた偽の値を変えても、別の接続元とはみなさない。
    real = api.client.headers["x-forwarded-for"]
    codes = []
    for index in range(21):
        api.client.headers["x-forwarded-for"] = f"203.0.113.{index}, {real}"
        codes.append(log_in(api, f"nobody-{index}", "wrong").status_code)
    assert codes == [403] * 20 + [429]
    assert log_in(server.connect(), "nobody", "wrong").status_code == 403


def test_initial_password_must_be_changed(server: Server) -> None:
    """管理者が決めたパスワードのままでは、記録を使えない。"""
    server.create("newcomer")
    api = server.connect()
    assert log_in(api, "newcomer", INITIAL_PASSWORD).status_code == 204
    assert api("get", "/session").json()["user"]["mustChangePassword"] is True
    for method, path in (("get", "/prescriptions"), ("get", "/account/devices"), ("post", "/account/totp")):
        assert error_of(api(method, path)) == "password_change_required"
    same = {"currentPassword": INITIAL_PASSWORD, "newPassword": INITIAL_PASSWORD}
    assert error_of(api("put", "/account/password", same)) == "weak_password"
    assert api("put", "/account/password", {**same, "newPassword": MEMBER_PASSWORD}).status_code == 204
    assert api("get", "/prescriptions").status_code == 200


def test_changing_password_ends_other_sessions(server: Server) -> None:
    """パスワードを変えると、変えた端末だけがログインしたままになる（S-10）。"""
    api, other = server.member("changer"), server.connect()
    log_in(other, "changer")
    change = {"currentPassword": "wrong", "newPassword": "another quiet evening"}
    assert api("put", "/account/password", change).status_code == 403
    assert api("put", "/account/password", {**change, "currentPassword": MEMBER_PASSWORD}).status_code == 204
    assert api("get", "/session").json()["state"] == "authenticated"
    assert other("get", "/session").json()["state"] == "anonymous"


def test_display_is_kept_per_account(server: Server) -> None:
    """画面のテーマ、明るさ、設定の見せ方は、本人の分だけが変わる。決まった値のほかは断る。"""
    api, other = server.member("display"), server.member("display-other")
    initial = {"theme": "asayake", "appearance": "system", "accountLayout": "grouped"}
    chosen = {"theme": "kompeito", "appearance": "dark", "accountLayout": "single"}
    assert server.connect()("put", "/account/display", chosen).status_code == 401
    assert api("put", "/account/display", chosen).status_code == 204
    # 値は Cookie と CSS の指定にも使うので、どんな文字列も入れさせない。
    wrongs = (
        {"theme": "x; path=/"},
        {"appearance": "<b>"},
        {"accountLayout": "single; path=/"},
        {"accountLayout": None},
    )
    for wrong in (*({**chosen, **changes} for changes in wrongs), {"theme": "asayake"}):
        assert api("put", "/account/display", wrong).status_code == 400
    assert api("get", "/session").json()["user"]["display"] == chosen
    assert other("get", "/session").json()["user"]["display"] == initial


def test_today_order_is_kept_per_account(server: Server) -> None:
    """「今日」の並び順は、本人の分だけが変わる。ログインしていない人、別のサイト、決まっていない値は断る（R-19a）。"""
    api, other = server.member("today-order"), server.member("today-order-other")
    assert server.connect()("put", "/account/today", {"order": "time"}).status_code == 401
    foreign = {"origin": "https://example.com"}
    assert api.client.put("/api/v1/account/today", json={"order": "time"}, headers=foreign).status_code == 403
    for wrong in ({"order": "id; drop table users"}, {"order": None}, {}):
        assert api("put", "/account/today", wrong).status_code == 400
    assert api("get", "/session").json()["user"]["today"] == {"order": "pending_first"}
    assert api("put", "/account/today", {"order": "time"}).status_code == 204
    assert api("get", "/session").json()["user"]["today"] == {"order": "time"}
    assert other("get", "/session").json()["user"]["today"] == {"order": "pending_first"}


def test_only_available_locales_are_accepted(server: Server) -> None:
    """用意した言語だけを選べる。値は Cookie とファイル名にも使うので、ほかの文字列を入れさせない。"""
    api = server.member("locale")
    assert server.connect()("put", "/account/locale", {"locale": "ja"}).status_code == 401
    assert api("get", "/session").json()["user"]["locale"] == "ja"
    assert api("put", "/account/locale", {"locale": "ja"}).status_code == 204
    for wrong in ("en", "JA", "../ja", "ja; path=/", None):
        assert api("put", "/account/locale", {"locale": wrong}).status_code == 400
    assert api("get", "/session").json()["user"]["locale"] == "ja"


def test_time_zone_is_kept_per_account(server: Server) -> None:
    """タイムゾーンは本人の分だけが変わる。地域の名前のほかは断る。"""
    api, other = server.member("traveler"), server.member("stay-home")
    initial = {"name": "Asia/Tokyo", "auto": False, "previous": None}
    chosen = {"name": "America/New_York", "auto": True}
    assert server.connect()("put", "/account/time-zone", chosen).status_code == 401
    assert api("get", "/session").json()["user"]["timeZone"] == initial
    # 名前が変わった地域は、ブラウザーによって古い名前でも新しい名前でも送られる。
    for name in ("UTC", "Asia/Calcutta", "Asia/Kolkata", chosen["name"]):
        assert api("put", "/account/time-zone", {**chosen, "name": name}).status_code == 204
    # 時差だけの値は、夏時間を表せないので受け付けない。
    for name in ("", "+09:00", "Asia/Nowhere", "../etc/localtime", "<b>", "A" * 65, None):
        assert api("put", "/account/time-zone", {**chosen, "name": name}).status_code == 400
    # 位置情報そのものは、送られても保存も返しもしない。
    assert api("put", "/account/time-zone", {**chosen, "latitude": 40.7}).status_code == 204
    assert api("get", "/session").json()["user"]["timeZone"] == {**chosen, "previous": "Asia/Kolkata"}
    assert other("get", "/session").json()["user"]["timeZone"] == initial


def test_totp(server: Server) -> None:
    """2 要素認証を有効にすると、コードなしではログインできない。使ったコードは使い回せない（S-08）。"""
    api = server.member("careful")
    secret = api("post", "/account/totp").json()["secret"]
    # 登録の途中では、まだ求めない。
    assert log_in(server.connect(), "careful").status_code == 204
    assert api("put", "/account/totp", {"code": "000000"}).status_code == 403
    backup = api("put", "/account/totp", {"code": totp(secret, -1)}).json()["codes"]
    assert len(backup) == 10
    assert api("post", "/account/totp").status_code == 403

    assert error_of(log_in(server.connect(), "careful")) == "second_factor_required"
    # パスワードが違うときは、2 要素認証を使っていることも伝えない。
    assert error_of(log_in(server.connect(), "careful", "wrong")) == "wrong_credentials"
    code = totp(secret)
    assert log_in(server.connect(), "careful", code=code).status_code == 204
    assert error_of(log_in(server.connect(), "careful", code=code)) == "wrong_credentials"

    # 予備コードは 1 回だけ使える。区切りや大文字の違いは問わない。
    assert log_in(server.connect(), "careful", code=backup[0].replace("-", " ").lower()).status_code == 204
    assert log_in(server.connect(), "careful", code=backup[0]).status_code == 403
    renewed = api("post", "/account/backup-codes").json()["codes"]
    assert log_in(server.connect(), "careful", code=backup[1]).status_code == 403
    assert log_in(server.connect(), "careful", code=renewed[0]).status_code == 204

    # 2 要素認証のコードの総当たりでも停止する。
    for index in range(10):
        log_in(server.connect(), "careful", code=f"{index:06}")
    assert server.find("careful")["locked"] is True

    # スマホも予備コードもなくしたら、管理者が外せる。本人には知らせる。
    changes = {"removeTotp": True, "unlock": True}
    assert server.admin("patch", "/users/{id}", changes, id=server.id_of("careful")).status_code == 204
    assert api("get", "/session").json()["state"] == "anonymous"
    assert log_in(api, "careful").status_code == 204
    assert api("get", "/session").json()["user"]["passwordWasReset"] is True


def test_secrets_are_not_stored_as_plain_text(server: Server) -> None:
    """DB のファイルに、TOTP の鍵、予備コード、セッションのトークンを平文で残さない。"""
    api = server.member("secretive")
    secret = api("post", "/account/totp").json()["secret"]
    backup = api("put", "/account/totp", {"code": totp(secret, -1)}).json()["codes"]
    token = api.client.cookies["medoteh_session"]
    for value in (secret, backup[0], token, MEMBER_PASSWORD):
        assert not server.container.database_has(value)
    # 調べ方が正しいことも確かめる。平文で残るログイン名は見つかる。
    assert server.container.database_has("secretive")


@pytest.mark.parametrize(("column", "days"), [("last_used_at", 15), ("created_at", 91)])
def test_sessions_expire(server: Server, column: str, days: int) -> None:
    """使わないまま 14 日、使っていても 90 日で切れる（S-10）。"""
    name = f"sleeper-{days}"
    api = server.member(name)
    move = f"update sessions set {column} = ? where user_id = ?"
    server.container.sql(move, ago(days=days - 2), server.id_of(name))
    assert api("get", "/prescriptions").status_code == 200
    server.container.sql(move, ago(days=days), server.id_of(name))
    assert api("get", "/prescriptions").status_code == 401


def test_important_operations_need_recent_verification(server: Server) -> None:
    """盗まれたセッションだけでは、認証の設定を変えたり、アカウントを消したりできない（S-10）。"""
    api = server.member("walker")
    for user in ("walker", "admin"):
        old = "update sessions set verified_at = ? where user_id = ?"
        server.container.sql(old, ago(minutes=11), server.id_of(user))
    for method, path in (("post", "/account/totp"), ("delete", "/account/totp"), ("delete", "/account")):
        assert error_of(api(method, path)) == "reauthentication_required"
    account = {"loginName": "x", "password": INITIAL_PASSWORD}
    for call in (
        server.admin("post", "/users", account),
        server.admin("patch", "/users/{id}", {"isAdmin": True}, id=server.id_of("walker")),
        server.admin("delete", "/users/{id}", id=server.id_of("walker")),
    ):
        assert error_of(call) == "reauthentication_required"
    assert server.admin("put", "/session/verification", {"password": ADMIN["password"]}).status_code == 204

    for _ in range(5):
        assert api("put", "/session/verification", {"password": "wrong"}).status_code == 403
    assert api("put", "/session/verification", {"password": MEMBER_PASSWORD}).status_code == 429


def test_devices(server: Server) -> None:
    """端末の一覧から、自分の端末だけをログアウトさせられる。"""
    phone, tablet, stranger = server.member("owner"), server.connect(), server.member("stranger")
    agent = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Mobile Safari/604.1 <b>"
    tablet.client.headers["user-agent"] = agent
    log_in(tablet, "owner")
    devices = phone("get", "/account/devices").json()["devices"]
    target = next(device for device in devices if not device["current"])
    # 送られた文字列は残さず、決まった語だけを出す。
    assert target["device"] == "iPhone / Safari"
    assert stranger("delete", "/account/devices/{id}", id=target["id"]).status_code == 404
    assert tablet("get", "/prescriptions").status_code == 200
    assert phone("delete", "/account/devices/{id}", id=target["id"]).status_code == 204
    assert tablet("get", "/prescriptions").status_code == 401
    log_in(tablet, "owner")
    assert phone("delete", "/account/devices").status_code == 204
    assert tablet("get", "/prescriptions").status_code == 401
    assert phone("get", "/prescriptions").status_code == 200


def test_administrator_resets_password(server: Server) -> None:
    """再設定は本人に知らせ、履歴にも残す（S-11、S-15）。"""
    member = server.member("managed")
    user_id = server.id_of("managed")
    assert server.admin("patch", "/users/{id}", {"password": INITIAL_PASSWORD}, id=user_id).status_code == 204
    assert member("get", "/session").json()["state"] == "anonymous"
    assert log_in(member, "managed", INITIAL_PASSWORD).status_code == 204
    user = member("get", "/session").json()["user"]
    assert user["passwordWasReset"] is True and user["mustChangePassword"] is True
    member("delete", "/session/notice")
    assert member("get", "/session").json()["user"]["passwordWasReset"] is False
    change = {"currentPassword": INITIAL_PASSWORD, "newPassword": MEMBER_PASSWORD}
    member("put", "/account/password", change)
    reset = [e for e in member("get", "/account/history").json()["entries"] if e["action"] == "password_reset"]
    assert len(reset) == 1 and reset[0]["byOther"] is True


def test_disabled_account(server: Server) -> None:
    """停止した人はログインできず、再開すればできる。"""
    member = server.member("paused")
    user_id = server.id_of("paused")
    server.admin("patch", "/users/{id}", {"disabled": True}, id=user_id)
    assert member("get", "/session").json()["state"] == "anonymous"
    assert error_of(log_in(member, "paused")) == "wrong_credentials"
    server.admin("patch", "/users/{id}", {"disabled": False}, id=user_id)
    assert log_in(member, "paused").status_code == 204


def test_multiple_administrators(server: Server) -> None:
    """管理者を増やしたり外したりできる（R-48）。自分自身は変えられないので、管理者は必ず残る。"""
    member = server.member("deputy")
    assert member("get", "/users").status_code == 403
    server.admin("patch", "/users/{id}", {"isAdmin": True}, id=server.id_of("deputy"))
    assert member("get", "/users").status_code == 200
    # 増えた管理者でも、ほかの人の記録は見られない。
    record = server.admin("post", "/prescriptions", prescription()).json()
    assert member("get", "/prescriptions/{id}", id=record["id"]).status_code == 404
    for change in ({"disabled": True}, {"isAdmin": False}, {"password": INITIAL_PASSWORD}):
        assert member("patch", "/users/{id}", change, id=server.id_of("deputy")).status_code == 403
    server.admin("patch", "/users/{id}", {"isAdmin": False}, id=server.id_of("deputy"))
    assert member("get", "/users").status_code == 403


def test_members_cannot_manage_accounts(server: Server) -> None:
    """管理者でなければ、アカウントやサーバーの状態を見ることも変えることもできない。"""
    member = server.member("ordinary")
    admin_id = server.id_of("admin")
    assert member("get", "/users").status_code == 403
    assert member("get", "/server-status").status_code == 403
    assert member("post", "/users", {"loginName": "x", "password": INITIAL_PASSWORD}).status_code == 403
    assert member("patch", "/users/{id}", {"disabled": True}, id=admin_id).status_code == 403
    assert member("delete", "/users/{id}", id=admin_id).status_code == 403


def test_deleted_account_is_purged_after_30_days(start_container: Callable[..., Container]) -> None:
    """削除するとすぐに使えなくなり、30 日後に記録ごと消える。それまでは取り消せる（R-47）。"""
    server = set_up(start_container("-e", "MEDOTEH_TLS=off", "-e", "MEDOTEH_TRUST_PROXY=true"))
    # 最後の管理者は、自分を削除できない。
    assert error_of(server.admin("delete", "/account")) == "last_administrator"

    members = {name: visit(server.member(name)) for name in ("early", "late")}
    for member in members.values():
        assert member("post", "/prescriptions", prescription(hospital="消える病院")).status_code == 201
        # アカウントに付く設定が残っていると、完全に消すときに外部キー制約で失敗する。
        settings = member("get", "/timings").json()["settings"]
        assert member("put", "/account/timings", settings).status_code == 204
        assert member("post", "/timings", {"name": "休憩", "icon": "mug", "time": "15:00"}).status_code == 201
        preset = {"name": "朝夕", "icon": "bag", "dosage": scheduled()}
        assert member("post", "/dosage-presets", preset).status_code == 201
        assert member("put", "/account/ai", {"enabled": True}).status_code == 204
        register(member)
        assert member("delete", "/account").status_code == 204
        assert member("get", "/session").json()["state"] == "anonymous"
    assert log_in(server.connect(), "early").status_code == 403
    # 消えるまでは、同じ名前で別の人が入れ替わることもできない。
    taken = {"loginName": "early", "password": INITIAL_PASSWORD}
    assert error_of(server.admin("post", "/users", taken)) == "login_name_taken"

    user_id = server.id_of("early")
    server.admin("patch", "/users/{id}", {"restore": True}, id=user_id)
    assert log_in(members["early"], "early").status_code == 204
    assert len(members["early"]("get", "/prescriptions").json()["prescriptions"]) == 1
    assert server.admin("delete", "/users/{id}", id=user_id).status_code == 204

    move = "update users set deleted_at = ? where login_name = ?"
    server.container.sql(move, ago(days=31), "early")
    server.container.sql(move, ago(days=29), "late")
    docker("restart", server.container.id)
    server.container.wait_until_healthy()
    api = connect(f"http://{server.container.address(3000)}")
    api("post", "/session", ADMIN)
    assert [user["loginName"] for user in api("get", "/users").json()["users"]] == ["admin", "late"]


def test_recovery_code_mode(start_container: Callable[..., Container]) -> None:
    """本人の復旧コードがなければ、管理者でもパスワードと 2 要素認証を変えられない（S-15）。"""
    server = set_up(
        start_container(
            "-e", "MEDOTEH_TLS=off", "-e", "MEDOTEH_TRUST_PROXY=true", "-e", "MEDOTEH_PASSWORD_RESET=recovery-code"
        )
    )
    assert server.admin("get", "/users").json()["recoveryCodeRequired"] is True
    user_id = server.create("private")
    reset = {"password": INITIAL_PASSWORD}
    # 一度も使っていないアカウントなら、コードなしで決め直せる。
    assert server.admin("patch", "/users/{id}", reset, id=user_id).status_code == 204

    member = server.connect()
    log_in(member, "private", INITIAL_PASSWORD)
    member("put", "/account/password", {"currentPassword": INITIAL_PASSWORD, "newPassword": MEMBER_PASSWORD})
    # 本人がコードを受け取る前でも、使い始めた後は再設定できない。
    assert error_of(server.admin("patch", "/users/{id}", reset, id=user_id)) == "recovery_code_required"
    assert member("get", "/session").json()["user"]["needsRecoveryCode"] is True
    [code] = member("post", "/account/recovery-code").json()["codes"]
    assert member("get", "/session").json()["user"]["needsRecoveryCode"] is False

    # 本人が作り直すと、前のコードは使えなくなる。
    old, [code] = code, member("post", "/account/recovery-code").json()["codes"]
    stale = {**reset, "recoveryCode": old}
    assert error_of(server.admin("patch", "/users/{id}", stale, id=user_id)) == "recovery_code_required"

    for change in (reset, {**reset, "recoveryCode": "AAAA-BBBB"}, {"removeTotp": True}, {**reset, "disabled": True}):
        assert error_of(server.admin("patch", "/users/{id}", change, id=user_id)) == "recovery_code_required"
    # 断られた操作は、一部だけが行われることもない。
    assert member("get", "/prescriptions").status_code == 200
    assert server.admin("patch", "/users/{id}", {**reset, "recoveryCode": code}, id=user_id).status_code == 204
    # 一度使ったコードは使えない。
    assert server.admin("patch", "/users/{id}", {**reset, "recoveryCode": code}, id=user_id).status_code == 403
