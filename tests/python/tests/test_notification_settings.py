"""通知の設定と、メールサーバーとのやり取りのテスト（R-32 から R-35、S-29 から S-32）。"""

import ssl
import time
from typing import Any

import pytest

from conftest import Server, ago, docker, log_in
from contract import Api
from smtp import PASSWORD, USER, FakeSmtp, start_smtp

ADDRESS = "reader@mail.test"
SETTINGS = {
    "enabled": False,
    "address": None,
    "doses": True,
    "lowStock": True,
    "lowStockDays": 3,
    "hideNames": False,
}


@pytest.fixture(scope="module")
def server(mail_server: Server) -> Server:
    """偽のメールサーバーに届く、サーバー。"""
    return mail_server


def smtp_input(smtp: FakeSmtp, **changes: Any) -> dict[str, Any]:
    """認証と STARTTLS を使う、メールサーバーの入力を作る。"""
    given = {"host": "mail.test", "port": smtp.port, "security": "starttls", "userName": USER, "sender": USER}
    return {**given, "password": PASSWORD, **changes}


def set_smtp(api: Api, given: dict[str, Any]) -> None:
    """メールサーバーと、受け取るアドレスを登録する。"""
    assert api("put", "/account/notifications/smtp", given).status_code == 204
    assert api("put", "/account/notifications", {**SETTINGS, "address": ADDRESS}).status_code == 204


def send_test(api: Api) -> str | None:
    """テストメールを送り、送れなかった理由を返す。"""
    response = api("post", "/account/notifications/test")
    assert response.status_code == 200
    return response.json()["lastResult"]["failure"]


def error_of(response: Any) -> str:
    """失敗の種類を取り出す。"""
    return response.json()["error"]["code"]


def test_settings_start_off(server: Server, smtp: FakeSmtp) -> None:
    """初めは OFF で、宛先もメールサーバーもない。揃うまで、テストメールも送れない。"""
    api = server.member("starter")
    assert api("get", "/account/notifications").json() == {**SETTINGS, "smtp": None, "lastResult": None}
    assert api("post", "/account/notifications/test").status_code == 404
    api("put", "/account/notifications", {**SETTINGS, "address": ADDRESS})
    assert api("post", "/account/notifications/test").status_code == 404
    changed = {**SETTINGS, "enabled": True, "address": ADDRESS, "lowStockDays": 7, "hideNames": True, "doses": False}
    assert api("put", "/account/notifications", changed).status_code == 204
    assert api("get", "/account/notifications").json() == {**changed, "smtp": None, "lastResult": None}
    assert smtp.connections == 0


def test_test_mail_and_secret_password(server: Server, smtp: FakeSmtp) -> None:
    """暗号化した通信で、認証して送る。パスワードは API にも DB にもログにも出さない（S-30）。"""
    api = server.member("sender")
    set_smtp(api, smtp_input(smtp))
    assert send_test(api) is None
    [mail] = smtp.mails
    assert (mail.sender, mail.recipients, mail.encrypted, mail.user) == (USER, [ADDRESS], True, USER)
    assert mail.subject == "medoteh のテストメール" and "通知を受け取れます" in mail.text
    # HTML を読まないソフトのために、同じ内容をただの文字でも送る。
    assert mail.message.get_content_type() == "multipart/alternative"
    assert mail.html.count("medoteh のテストメール") == 2 and "通知を受け取れます" in mail.html

    # 色は、受け取る人のテーマに合わせる。明るさを決めた人には、端末による切り替えを入れない。
    assert "#232a5c" in mail.html and "prefers-color-scheme:dark" in mail.html
    api("put", "/account/display", {"theme": "kompeito", "appearance": "dark", "accountLayout": "grouped"})
    assert send_test(api) is None
    themed = smtp.mails[-1].html
    assert "#2c1830" in themed and "#232a5c" not in themed and "prefers-color-scheme" not in themed

    settings = api("get", "/account/notifications")
    assert settings.json()["smtp"]["hasPassword"] is True and PASSWORD not in settings.text
    assert not server.container.database_has(PASSWORD)
    logs = docker("logs", server.container.id)
    assert PASSWORD not in logs and ADDRESS not in logs


def test_implicit_tls_and_plain(server: Server, smtp: FakeSmtp, smtp_context: ssl.SSLContext) -> None:
    """初めから暗号化する通信と、認証も暗号化もしない家の中のメールサーバーも使える。"""
    api = server.member("variants")
    encrypted = start_smtp(smtp_context, implicit_tls=True)
    set_smtp(api, smtp_input(encrypted, security="tls"))
    assert send_test(api) is None and encrypted.mails[0].encrypted
    set_smtp(api, smtp_input(encrypted, security="tls", host="other.test"))
    assert send_test(api) == "certificate" and len(encrypted.mails) == 1

    set_smtp(api, smtp_input(smtp, security="none", userName=None))
    assert api("get", "/account/notifications").json()["smtp"]["hasPassword"] is False
    assert send_test(api) is None
    [mail] = smtp.mails
    assert (mail.encrypted, mail.user) == (False, None)


def test_encryption_is_never_lowered(server: Server, smtp: FakeSmtp) -> None:
    """暗号化を選んだら、相手が応じないか、証明書が違うときに、パスワードも本文も送らない（S-30）。"""
    api = server.member("strict")
    set_smtp(api, smtp_input(smtp))
    smtp.refusals["STARTTLS"] = "454 no"
    assert send_test(api) == "insecure"
    smtp.offers_tls = False
    assert send_test(api) == "insecure"
    smtp.reset()
    for security in ("starttls", "tls"):
        set_smtp(api, smtp_input(smtp, host="other.test", security=security))
        assert send_test(api) == ("certificate" if security == "starttls" else "insecure")
    assert not {"AUTH", "MAIL"} & set(smtp.commands)


@pytest.mark.parametrize(
    ("refusals", "failure"),
    [
        ({"AUTH": "535 秘密の内部の文"}, "unauthorized"),
        ({"MAIL": "550 秘密の内部の文"}, "sender_rejected"),
        ({"RCPT": "550 秘密の内部の文"}, "recipient_rejected"),
        ({"DATA": "554 秘密の内部の文"}, "rejected"),
    ],
)
def test_refusals(server: Server, smtp: FakeSmtp, refusals: dict[str, str], failure: str) -> None:
    """断られた理由を、決まった種類だけで伝える。相手の文は見せない（S-29）。"""
    name = "refused"
    if not any(user["loginName"] == name for user in server.admin("get", "/users").json()["users"]):
        server.member(name)
    api = server.connect()
    assert log_in(api, name).status_code == 204
    set_smtp(api, smtp_input(smtp))
    smtp.refusals.update(refusals)
    response = api("post", "/account/notifications/test")
    assert response.json()["lastResult"]["failure"] == failure and "秘密" not in response.text
    assert "秘密" not in docker("logs", server.container.id)


def test_unreachable_and_slow_servers(server: Server, smtp: FakeSmtp) -> None:
    """つなげない相手と、応じない相手を区別し、決めた時間で打ち切る。"""
    api = server.member("slow")
    for changes in ({"port": 1}, {"host": "none.invalid"}):
        set_smtp(api, smtp_input(smtp, **changes))
        assert send_test(api) == "unreachable"
    set_smtp(api, smtp_input(smtp))
    smtp.delay = 15
    started = time.monotonic()
    assert send_test(api) == "timeout"
    assert time.monotonic() - started < 14


def test_forbidden_addresses(server: Server, smtp: FakeSmtp) -> None:
    """サーバー自身とリンクローカルには、書き方や名前を変えてもつながない（S-29）。"""
    api = server.member("attacker")
    for host in ("127.0.0.1", "2130706433", "localhost", "loop.test", "::1", "::ffff:127.0.0.1", "169.254.169.254"):
        set_smtp(api, smtp_input(smtp, host=host, port=3000, security="none", userName=None))
        assert send_test(api) == "address_not_allowed", host


def test_password_is_not_reused_elsewhere(server: Server, smtp: FakeSmtp) -> None:
    """つなぐ相手か守り方を変えたら、パスワードを入れ直してもらう。差出人だけなら、そのまま使える（S-30）。"""
    api = server.member("keeper")
    set_smtp(api, smtp_input(smtp))
    kept = smtp_input(smtp)
    del kept["password"]
    for change in ({"host": "other.test"}, {"port": 1}, {"security": "none"}, {"userName": "other"}):
        refused = api("put", "/account/notifications/smtp", {**kept, **change})
        assert error_of(refused) == "smtp_password_required", change
    assert api("put", "/account/notifications/smtp", {**kept, "sender": "other@mail.test"}).status_code == 204
    assert api("get", "/account/notifications").json()["lastResult"] is None
    assert send_test(api) is None and smtp.mails[0].sender == "other@mail.test"

    # 消したら、パスワードも残さない。
    assert api("delete", "/account/notifications/smtp").status_code == 204
    assert api("get", "/account/notifications").json()["smtp"] is None
    assert error_of(api("put", "/account/notifications/smtp", kept)) == "smtp_password_required"


def test_invalid_input_is_rejected(server: Server, smtp: FakeSmtp) -> None:
    """改行や余分な宛先を入れて、命令やヘッダーを足せない（S-32）。"""
    api = server.member("invalid")
    bad_smtp = [
        {"host": ""},
        {"host": "mail.test\r\nQUIT"},
        {"host": "smtp://mail.test"},
        {"port": 0},
        {"port": 65536},
        {"security": "other"},
        {"userName": "a\r\nRCPT TO:<x@evil.test>"},
        {"password": "a\nb"},
        {"sender": "a@mail.test\r\nBcc: x@evil.test"},
        {"sender": "a@mail.test, x@evil.test"},
    ]
    for change in bad_smtp:
        assert api("put", "/account/notifications/smtp", smtp_input(smtp, **change)).status_code == 400, change
    bad_settings = [
        {"address": "a@mail.test,x@evil.test"},
        {"address": "a@mail.test\nBcc: x@evil.test"},
        {"address": "medoteh <a@mail.test>"},
        {"address": ""},
        {"lowStockDays": 0},
        {"lowStockDays": 31},
        {"lowStockDays": 1.5},
    ]
    for change in bad_settings:
        assert api("put", "/account/notifications", {**SETTINGS, **change}).status_code == 400, change


def test_settings_need_the_owner_and_verification(server: Server, smtp: FakeSmtp) -> None:
    """通知を止めることと、宛先とメールサーバーの変更には、本人確認が要る。ほかの人の設定には触れない（S-12）。"""
    for method, path in (("get", ""), ("put", ""), ("put", "/smtp"), ("delete", "/smtp"), ("post", "/test")):
        body = {} if method == "put" else None
        assert server.connect()(method, f"/account/notifications{path}", body).status_code == 401
    api, other = server.member("verified"), server.member("bystander")
    set_smtp(api, smtp_input(smtp))
    given = {**SETTINGS, "address": ADDRESS, "enabled": True}
    api("put", "/account/notifications", given)
    expire = "update sessions set verified_at = ? where user_id = ?"
    server.container.sql(expire, ago(minutes=11), server.id_of("verified"))
    refused = [
        api("put", "/account/notifications/smtp", smtp_input(smtp)),
        api("delete", "/account/notifications/smtp"),
        api("put", "/account/notifications", {**given, "enabled": False}),
        api("put", "/account/notifications", {**given, "address": "thief@evil.test"}),
        api("put", "/account/notifications", {**given, "address": None}),
    ]
    assert {error_of(response) for response in refused} == {"reauthentication_required"}
    assert api("put", "/account/notifications", {**given, "hideNames": True}).status_code == 204
    assert api("get", "/account/notifications").json()["address"] == ADDRESS
    assert other("get", "/account/notifications").json()["smtp"] is None
    assert other("post", "/account/notifications/test").status_code == 404
