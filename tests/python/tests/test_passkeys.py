"""パスキーの登録とログインと、それを破ろうとする操作のテスト（S-09）。"""

from concurrent.futures import ThreadPoolExecutor
from typing import Any

import httpx
import pytest

from authenticator import USER_PRESENT, Passkey, encode
from conftest import INITIAL_PASSWORD, Server, ago, connect, docker, log_in
from contract import Api
from data import totp

DOMAIN = "medoteh.test"


def error_of(response) -> str:
    """失敗の種類を取り出す。"""
    return response.json()["error"]["code"]


def visit(api: Api, domain: str = DOMAIN) -> Api:
    """正式な証明書のあるドメイン名で開いたことにする。

    HTTPS で届いたとは伝えない。Cookie に Secure が付き、HTTP でつなぐテストから送れなくなるためである。
    """
    api.client.headers.update({"origin": f"https://{domain}", "x-forwarded-host": domain})
    return api


def register(api: Api, domain: str = DOMAIN) -> Passkey:
    """パスキーを登録する。"""
    options = api("post", "/account/passkeys/options").json()
    passkey = Passkey(origin=f"https://{domain}", domain=domain, handle=options["user"]["id"])
    assert api("post", "/account/passkeys", passkey.register(options)).status_code == 204
    return passkey


def owned(api: Api) -> list[dict]:
    """登録したパスキーの一覧。"""
    return api("get", "/account/passkeys").json()["passkeys"]


def test_register_and_manage(server: Server) -> None:
    """登録し、名前を変え、消す。ほかの人のものは、見ることも変えることもできない。"""
    api, stranger = visit(server.member("holder")), visit(server.member("stranger"))
    options = api("post", "/account/passkeys/options").json()
    assert options["rp"] == {"name": "medoteh", "id": DOMAIN}
    # 本人確認を必ず求め、ログイン名を入れずに選べるようにする。
    assert options["authenticatorSelection"]["userVerification"] == "required"
    assert options["authenticatorSelection"]["residentKey"] == "required"
    # 端末に残る値から、アカウントの番号を知られない。
    assert options["user"]["id"] != encode(str(server.id_of("holder")).encode())

    api.client.headers["user-agent"] = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/604.1 <b>"
    register(api)
    [passkey] = owned(api)
    assert (passkey["name"], passkey["domain"], passkey["lastUsedAt"]) == ("iPhone / Safari", DOMAIN, None)
    # 同じ端末に 2 つ作らせないように、今あるものを伝える。知らない接続の方法は取り除く。
    again = api("post", "/account/passkeys/options").json()
    assert [known["transports"] for known in again["excludeCredentials"]] == [["internal"]]
    assert again["user"]["id"] == options["user"]["id"]

    assert owned(stranger) == []
    assert stranger("put", "/account/passkeys/{id}", {"name": "x"}, id=passkey["id"]).status_code == 404
    assert stranger("delete", "/account/passkeys/{id}", id=passkey["id"]).status_code == 404
    for wrong in ("", "  ", "a" * 51, None):
        assert api("put", "/account/passkeys/{id}", {"name": wrong}, id=passkey["id"]).status_code == 400
    assert api("put", "/account/passkeys/{id}", {"name": " 自分の電話 "}, id=passkey["id"]).status_code == 204
    assert owned(api)[0]["name"] == "自分の電話"
    assert api("delete", "/account/passkeys/{id}", id=passkey["id"]).status_code == 204
    assert owned(api) == []
    actions = [entry["action"] for entry in api("get", "/account/history").json()["entries"]]
    assert actions[:2] == ["passkey_removed", "passkey_added"]


def test_login_is_required(server: Server) -> None:
    """ログインしていない人と、別のサイトからは、何もできない。最近の本人確認も必ず求める（S-04、S-10）。"""
    guest = visit(server.connect())
    fake = Passkey().register({"challenge": "AAAA"})
    for method, path, body in (
        ("get", "/account/passkeys", None),
        ("post", "/account/passkeys/options", None),
        ("post", "/account/passkeys", fake),
    ):
        assert guest(method, path, body).status_code == 401
    assert guest("delete", "/account/passkeys/{id}", id=1).status_code == 401

    api = visit(server.member("forgetful"))
    register(api)
    [passkey] = owned(api)
    foreign = {"origin": "https://evil.test"}
    assert api.client.post("/api/v1/account/passkeys/options", headers=foreign).status_code == 403
    server.container.sql(
        "update sessions set verified_at = ? where user_id = ?", ago(minutes=11), server.id_of("forgetful")
    )
    assert error_of(api("post", "/account/passkeys/options")) == "reauthentication_required"
    assert error_of(api("post", "/account/passkeys", fake)) == "reauthentication_required"
    assert error_of(api("delete", "/account/passkeys/{id}", id=passkey["id"])) == "reauthentication_required"


def test_only_domain_names_can_have_passkeys(server: Server) -> None:
    """IP アドレスで開いたときは、使えないことを伝える。"""
    api = server.member("by-address")
    for host in ("192.0.2.10:3443", "[2001:db8::1]:3443"):
        api.client.headers.update({"origin": f"https://{host}", "x-forwarded-host": host})
        assert api("get", "/account/passkeys").json()["domain"] is None
        assert error_of(api("post", "/account/passkeys/options")) == "passkey_unavailable"
    visit(api, f"{DOMAIN}:3443")
    assert api("get", "/account/passkeys").json()["domain"] == DOMAIN


@pytest.mark.parametrize(
    "broken",
    [
        {"origin": "https://evil.test"},
        {"origin": "http://medoteh.test"},
        {"origin": "https://medoteh.test.evil.test"},
        {"domain": "evil.test"},
        {"flags": USER_PRESENT},  # 指紋や PIN を確かめていない
        {"flags": 0},
    ],
)
def test_wrong_registrations_are_rejected(server: Server, broken: dict) -> None:
    """別のサイトのためのものや、本人を確かめていないものは登録しない。"""
    api = visit(server.admin)
    options = api("post", "/account/passkeys/options").json()
    before = owned(api)
    response = api("post", "/account/passkeys", Passkey(**broken).register(options))
    assert error_of(response) == "passkey_rejected"
    assert owned(api) == before


def test_challenges_belong_to_one_person_and_one_use(server: Server) -> None:
    """サーバーが作った値だけを、その人の登録に、1 回だけ使える。"""
    api, other = visit(server.member("first")), visit(server.member("second"))
    options = api("post", "/account/passkeys/options").json()
    challenge = options["challenge"]
    flipped = challenge[:-2] + ("A" if challenge[-2] != "A" else "B") + challenge[-1]
    for wrong in ("", "AAAA", flipped, encode(b"x" * 54), challenge[:40]):
        forged = Passkey().register({"challenge": wrong})
        assert error_of(api("post", "/account/passkeys", forged)) == "passkey_rejected"
    assert error_of(other("post", "/account/passkeys", Passkey().register(options))) == "passkey_rejected"
    login = Passkey().register(options, kind="webauthn.get")
    assert error_of(api("post", "/account/passkeys", login)) == "passkey_rejected"
    assert owned(api) == owned(other) == []

    passkey = Passkey()
    assert api("post", "/account/passkeys", passkey.register(options)).status_code == 204
    assert error_of(api("post", "/account/passkeys", Passkey().register(options))) == "passkey_rejected"
    # 同じパスキーを、ほかの人のものとして登録させない。
    mine = other("post", "/account/passkeys/options").json()
    assert error_of(other("post", "/account/passkeys", passkey.register(mine))) == "passkey_rejected"
    assert len(owned(api)) == 1 and owned(other) == []


def test_malformed_registrations(server: Server) -> None:
    """形の崩れた入力で、サーバーの失敗（500）を起こさせない。"""
    api = visit(server.member("fuzzer"))
    options = api("post", "/account/passkeys/options").json()
    good = Passkey().register(options)

    def change(**response: object) -> dict:
        return {**good, "response": {**good["response"], **response}}

    for wrong in (
        {},
        {**good, "id": "あ"},
        {**good, "id": "a" * 1365},
        {**good, "type": "x"},
        change(clientDataJSON=1),
    ):
        assert api("post", "/account/passkeys", wrong).status_code == 400
    for wrong in (
        {**good, "id": "AAAA"},
        {**good, "id": "AAAA", "rawId": "AAAA"},
        change(attestationObject="AAAA"),
        change(attestationObject=good["response"]["attestationObject"][:80]),
        change(attestationObject="v" * 60_000),
        change(clientDataJSON="AAAA"),
        change(clientDataJSON=encode(b"null")),
        change(clientDataJSON=encode(b'{"type":"webauthn.create","challenge":{"a":1}}')),
    ):
        assert error_of(api("post", "/account/passkeys", wrong)) == "passkey_rejected"
    assert api("post", "/account/passkeys", good).status_code == 204


def test_device_certificates_are_ignored(server: Server) -> None:
    """頼んでいない端末のメーカーの証明は、読まずに捨てる。中の URL へ、サーバーから通信させないため。"""
    api = visit(server.member("attested"))
    options = api("post", "/account/passkeys/options").json()
    statement = {"alg": -7, "sig": b"wrong", "x5c": [b"not a certificate"]}
    # 読んでいれば、証明が壊れているので断られる。
    response = api("post", "/account/passkeys", Passkey().register(options, form="packed", statement=statement))
    assert response.status_code == 204


def test_number_is_limited(server: Server) -> None:
    """1 人 10 個まで。同時に送っても超えられない。"""
    api = visit(server.member("collector"))
    options = [api("post", "/account/passkeys/options").json() for _ in range(12)]
    with ThreadPoolExecutor(6) as pool:
        statuses = list(
            pool.map(lambda one: api("post", "/account/passkeys", Passkey().register(one)).status_code, options)
        )
    assert sorted(statuses) == [204] * 10 + [409] * 2
    assert error_of(api("post", "/account/passkeys/options")) == "passkey_limit"


def enter(api: Api, passkey: Passkey, **changes: Any) -> httpx.Response:
    """パスキーでログインする。`changes` は署名のしかたを変える。"""
    options = api("post", "/session/passkey/options").json()
    return api("post", "/session/passkey", passkey.sign(options, **changes))


def test_log_in_with_only_a_passkey(server: Server) -> None:
    """ログイン名もパスワードもなしで、本人としてログインできる。2 要素認証のコードも求めない。"""
    api, other = visit(server.member("quick")), visit(server.member("slow"))
    secret = api("post", "/account/totp").json()["secret"]
    assert api("put", "/account/totp", {"code": totp(secret, -1)}).status_code == 200
    passkey, _ = register(api), register(other)
    assert api("get", "/session").json()["user"]["passkeyDomains"] == [DOMAIN]

    guest = visit(server.connect())
    # 誰が登録しているかを、ログインの前に知られない。
    assert guest("post", "/session/passkey/options").json()["allowCredentials"] == []
    assert enter(guest, passkey).status_code == 204
    assert guest("get", "/session").json()["user"]["loginName"] == "quick"
    assert owned(api)[0]["lastUsedAt"] is not None
    assert api("get", "/account/history").json()["entries"][0]["action"] == "login"
    # 消したら、もう使えない。
    api("delete", "/account/passkeys/{id}", id=owned(api)[0]["id"])
    assert error_of(enter(visit(server.connect()), passkey)) == "passkey_rejected"


def test_stopped_accounts(server: Server) -> None:
    """失敗が続いて停止しても、パスキーなら入れる。管理者が停止か削除をしたら入れない（S-07）。"""
    passkey = register(visit(server.member("attacked")))
    for _ in range(10):
        log_in(server.connect(), "attacked", "wrong")
    assert enter(visit(server.connect()), passkey).status_code == 204
    # 停止は解かないので、パスワードの推測を続けられない。
    assert server.find("attacked")["locked"] is True

    user_id = server.id_of("attacked")
    for stop, resume in (({"disabled": True}, {"disabled": False}), (None, {"restore": True})):
        if stop:
            server.admin("patch", "/users/{id}", stop, id=user_id)
        else:
            server.admin("delete", "/users/{id}", id=user_id)
        assert error_of(enter(visit(server.connect()), passkey)) == "passkey_rejected"
        server.admin("patch", "/users/{id}", resume, id=user_id)
        assert enter(visit(server.connect()), passkey).status_code == 204

    # 管理者がパスワードを再設定したら、パスキーで入っても、先に変えてもらう。
    server.admin("patch", "/users/{id}", {"password": INITIAL_PASSWORD}, id=user_id)
    api = visit(server.connect())
    assert enter(api, passkey).status_code == 204
    assert error_of(api("get", "/prescriptions")) == "password_change_required"


def test_forged_logins_are_rejected(server: Server) -> None:
    """盗んだ公開の情報や、偽サイトで取った署名では、ログインできない。"""
    api, other = visit(server.member("victim")), visit(server.member("attacker"))
    passkey, own = register(api), register(other)
    guest = visit(server.connect())
    forged = (
        passkey.change(key=Passkey().key),  # ID を知っていても、鍵がない
        own.change(id=passkey.id, handle=passkey.handle),
        own.change(handle=passkey.handle),  # 自分の鍵で、ほかの人を名乗る
        passkey.change(handle=None),
        passkey.change(origin="https://evil.test"),
        passkey.change(origin="https://evil.test", domain="evil.test"),
        passkey.change(domain="evil.test"),
        passkey.change(flags=USER_PRESENT),
        passkey.change(id=b"unknown"),
    )
    for wrong in forged:
        assert error_of(enter(guest, wrong)) == "passkey_rejected"
    assert error_of(enter(guest, passkey, kind="webauthn.create")) == "passkey_rejected"
    # 別のドメイン名で開いたサーバーには、そのドメイン名で署名しても入れない。
    elsewhere = passkey.change(origin="https://other.test", domain="other.test")
    assert error_of(enter(visit(server.connect(), "other.test"), elsewhere)) == "passkey_rejected"
    assert server.connect()("post", "/session/passkey/options").status_code == 409
    assert guest("get", "/session").json()["state"] == "anonymous"
    assert enter(guest, passkey).status_code == 204


def test_signatures_cannot_be_reused(server: Server) -> None:
    """盗み見た署名を、もう一度使えない。同時に送っても、1 回しか通らない。"""
    api = visit(server.member("watched"))
    passkey = register(api)
    signed = passkey.sign(visit(server.connect())("post", "/session/passkey/options").json())
    guests = [visit(server.connect()) for _ in range(8)]
    with ThreadPoolExecutor(8) as pool:
        statuses = list(pool.map(lambda guest: guest("post", "/session/passkey", signed).status_code, guests))
    assert sorted(statuses) == [204] + [403] * 7

    # ほかの使い道のために作った値への署名も使えない。
    for path in ("/session/verification/options", "/account/passkeys/options"):
        signed = passkey.sign(api("post", path).json())
        assert error_of(visit(server.connect())("post", "/session/passkey", signed)) == "passkey_rejected"
    signed = passkey.sign(guests[0]("post", "/session/passkey/options").json())
    assert error_of(api("put", "/session/verification", {"passkey": signed})) == "passkey_rejected"


def test_copied_keys_are_noticed(server: Server) -> None:
    """使った回数を数える端末では、回数が進んでいない署名を断る。写された鍵に気づくため。"""
    passkey = register(visit(server.member("counter")))
    for count, status in ((5, 204), (5, 403), (4, 403), (0, 403), (6, 204)):
        assert enter(visit(server.connect()), passkey, count=count).status_code == status


def test_malformed_logins(server: Server) -> None:
    """形の崩れた入力で、サーバーの失敗（500）を起こさせない。続ければ待たせる。"""
    passkey = register(visit(server.member("garbled")))
    guest = visit(server.connect())
    good = passkey.sign(guest("post", "/session/passkey/options").json())

    def change(**response: object) -> dict:
        return {**good, "response": {**good["response"], **response}}

    for wrong in ({}, change(signature=None), change(signature="*"), {**good, "id": {"$ne": 1}}, None):
        assert guest("post", "/session/passkey", wrong).status_code == 400
    broken = [
        change(signature="AAAA"),
        change(authenticatorData="AAAA"),
        change(clientDataJSON="AAAA"),
        change(clientDataJSON=encode(b"[]")),
        {**good, "rawId": "AAAA"},
    ]
    for wrong in broken * 4:
        assert error_of(guest("post", "/session/passkey", wrong)) == "passkey_rejected"
    assert error_of(guest("post", "/session/passkey", good)) == "too_many_attempts"
    assert visit(server.connect())("post", "/session/passkey", good).status_code == 204


def test_verification_with_a_passkey(server: Server) -> None:
    """重要な操作の前の本人確認に、自分のパスキーだけを使える（S-10）。"""
    api, other = visit(server.member("prudent")), visit(server.member("intruder"))
    passkey, foreign = register(api), register(other)
    server.container.sql(
        "update sessions set verified_at = ? where user_id = ?", ago(minutes=11), server.id_of("prudent")
    )
    assert visit(server.connect())("post", "/session/verification/options").status_code == 401

    def verify(with_key: Passkey) -> httpx.Response:
        options = api("post", "/session/verification/options").json()
        assert [known["id"] for known in options["allowCredentials"]] == [encode(passkey.id)]
        return api("put", "/session/verification", {"passkey": with_key.sign(options)})

    assert error_of(verify(foreign)) == "passkey_rejected"
    assert error_of(verify(passkey.change(flags=USER_PRESENT))) == "passkey_rejected"
    assert error_of(api("post", "/account/totp")) == "reauthentication_required"
    # 使うパスキーを指定したときは、利用者を表す値を付けない端末もある。
    assert verify(passkey.change(handle=None)).status_code == 204
    assert api("post", "/account/totp").status_code == 200


def test_challenges_do_not_survive_a_restart(server: Server) -> None:
    """再起動すると、使い終えた値を忘れる。前に作った値もすべて使えなくなるので、使い回せない。"""
    api = visit(server.member("rebooted"))
    passkey = register(api)
    signed = passkey.sign(api("post", "/session/passkey/options").json())
    assert api("post", "/session/passkey", signed).status_code == 204
    docker("restart", server.container.id)
    server.container.wait_until_healthy()
    guest = visit(connect(f"http://{server.container.address(3000)}"))
    assert error_of(guest("post", "/session/passkey", signed)) == "passkey_rejected"
    assert enter(guest, passkey).status_code == 204
