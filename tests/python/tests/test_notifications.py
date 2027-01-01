"""服薬の時刻、残量、操作の通知のテスト（R-32、R-35、R-36、S-12、S-31）。

定期処理は、コンテナの中で今と違う時刻を渡して動かす。メールは偽のメールサーバーで受け取る。
"""

import subprocess
import time
from collections.abc import Callable
from datetime import datetime, timedelta
from html.parser import HTMLParser
from typing import Any

import pytest

import clock
from conftest import Container, Server, docker, log_in, set_up
from contract import ROOT, Api
from data import as_needed, dose, medication, own_unit, prescription, scheduled
from smtp import FakeSmtp
from test_notification_settings import SETTINGS, smtp_input
from test_stock import add, next_dose, query, stock_of
from test_taken_doses import move_to_noon

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

NOTIFY = """
import { getDatabase } from "/app/src/server/db/client.ts";
import { notifyEveryone } from "/app/src/server/services/notifications.ts";
import { settleEveryone } from "/app/src/server/services/stock.ts";
for (const at of process.argv.slice(1)) {
  settleEveryone(getDatabase(), new Date(at));
  if ((await notifyEveryone(getDatabase(), new Date(at))) > 0) process.exit(1);
}
process.exit(0);
"""
MINUTE = timedelta(minutes=1)
SECRET = "秘密の薬"


@pytest.fixture(scope="module")
def server(mail_server: Server) -> Server:
    """偽のメールサーバーに届く、サーバー。"""
    return mail_server


def notify_command(server: Server, *times: datetime) -> list[str]:
    """それぞれの時点の定期処理を、順に動かすコマンド。"""
    script = ["node", "--input-type=module", "-e", NOTIFY]
    return ["exec", server.container.id, *script, *(at.isoformat() for at in times)]


def notify(server: Server, *times: datetime) -> None:
    """それぞれの時点の定期処理を、順に動かす。"""
    code = """
    const { getDatabase } = await load("server/db/client.ts");
    const { notifyEveryone } = await load("server/services/notifications.ts");
    const { settleEveryone } = await load("server/services/stock.ts");
    for (const at of args) {
      settleEveryone(getDatabase(), new Date(at));
      if ((await notifyEveryone(getDatabase(), new Date(at))) > 0) throw new Error("送れない通知がある");
    }
    """
    server.container.call(code, *(at.isoformat() for at in times))


def set_notifications(api: Api, name: str, **changes: Any) -> None:
    """通知の設定を変える。宛先は、ログイン名で見分けられるようにする。"""
    given = {**SETTINGS, "enabled": True, "address": f"{name}@mail.test", **changes}
    assert api("put", "/account/notifications", given).status_code == 204


class HtmlText(HTMLParser):
    """HTML に出てくる文字と、使われているタグと属性を集める。"""

    def __init__(self, html: str) -> None:
        super().__init__()
        self.texts: list[str] = []
        self.tags: set[str] = set()
        self.attributes: set[str] = set()
        self.images: list[str | None] = []
        self.feed(html)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.tags.add(tag)
        self.attributes |= {name for name, _ in attrs}
        self.images += [value for name, value in attrs if name == "src"]

    def handle_data(self, data: str) -> None:
        self.texts.append(data)


def notified_member(server: Server, smtp: FakeSmtp, name: str, **changes: Any) -> Api:
    """通知を ON にした利用者を作る。"""
    api = server.member(name)
    assert api("put", "/account/notifications/smtp", smtp_input(smtp)).status_code == 204
    set_notifications(api, name, **changes)
    return api


def received(smtp: FakeSmtp, name: str) -> list[tuple[str, str]]:
    """その利用者に届いたメールの、件名と本文。"""
    return [(mail.subject, mail.text) for mail in smtp.mails if mail.recipients == [f"{name}@mail.test"]]


def local_time(at: datetime) -> str:
    """日本での時刻。メールの書き方に合わせる。"""
    tokyo = at + timedelta(hours=9)
    return f"{tokyo.hour}:{tokyo.minute:02}"


def test_doses_are_sent_once_in_one_mail(server: Server, smtp: FakeSmtp) -> None:
    """予定の時刻に、同じ時刻の薬を 1 通で知らせる。時刻の前には送らず、2 度は送らない（R-35）。"""
    api = notified_member(server, smtp, "doses")
    record = add(api, name="見本錠 5mg", dosage=scheduled(dose("morning", "1.5"), dose("evening", "1.5")))
    packets = medication(name="見本散", unit=own_unit("さじ"), dosage=scheduled())
    # 頓服と、量を決めていない薬。量がなくても、時刻は知らせる。
    unknown = medication(
        name="量なし", dosage=scheduled(dose("morning", None), dose("evening", None)), totalOverride="9"
    )
    needed = medication(name="頓服薬", dosageForm="as_needed", dosage=as_needed(), totalOverride="9")
    api("post", "/prescriptions", prescription(medications=[packets, unknown, needed]))
    first = next_dose(api, record)
    notify(server, first - MINUTE)
    assert received(smtp, "doses") == []
    notify(server, first, first + MINUTE, first + 10 * MINUTE)
    [(subject, text)] = received(smtp, "doses")
    assert subject == f"{local_time(first)} のお薬の時間です"
    lines = text.splitlines()
    assert lines[0] == f"{local_time(first)} に飲む薬です。"
    assert sorted(line for line in lines if line.startswith("・")) == [
        "・見本散　1 さじ",
        "・見本錠 5mg　1.5 錠",
        "・量なし",
    ]
    # 次の回は、また別の 1 通になる。
    notify(server, next_dose(api, record))
    assert len(received(smtp, "doses")) == 2


def test_overlapping_runs_send_once(server: Server, smtp: FakeSmtp) -> None:
    """定期処理が重なっても、同じ知らせを 2 度送らない。"""
    api = notified_member(server, smtp, "race")
    first = next_dose(api, add(api))
    smtp.delay = 0.5
    running = [subprocess.Popen(["docker", *notify_command(server, first)]) for _ in range(4)]
    assert [process.wait(60) for process in running] == [0] * 4
    assert len(received(smtp, "race")) == 1


def test_names_are_never_in_subjects_and_can_be_hidden(server: Server, smtp: FakeSmtp) -> None:
    """件名には薬の名前を入れない。隠す設定では、メールのどこにも入れない（S-31）。"""
    api = notified_member(server, smtp, "hidden")
    record = add(api, name=SECRET, dosage=scheduled(dose("morning")), totalOverride="4")
    first = next_dose(api, record)
    notify(server, first)
    assert {subject for subject, _ in received(smtp, "hidden")} == {
        f"{local_time(first)} のお薬の時間です",
        "残りが少ない薬があります",
    }
    assert all(SECRET in text for _, text in received(smtp, "hidden"))

    smtp.mails.clear()
    set_notifications(api, "hidden", hideNames=True, lowStockDays=1)
    refilled = {"amount": "3", "firstDoseAt": None}
    api("put", "/medications/{id}/stock", refilled, id=record["medications"][0]["id"])
    notify(server, first + timedelta(days=1), first + timedelta(days=2))
    assert len(received(smtp, "hidden")) == 3
    assert not any(SECRET in mail.subject + mail.text + mail.html for mail in smtp.mails)
    assert all("1 種類" in text for _, text in received(smtp, "hidden"))
    # 送る前も、送った後も、本文を残さない。
    stored = query(server.container, "select * from notifications")
    assert SECRET not in str(stored) and SECRET not in docker("logs", server.container.id)


def test_html_shows_input_as_text(server: Server, smtp: FakeSmtp) -> None:
    """薬の名前に書いた HTML を働かせない。リンクと外のファイルも、アイコンのほかの画像も入れない（S-32）。"""
    api = notified_member(server, smtp, "html")
    name = """<img src="https://evil.test/a.png" onerror='x'>&amp;錠"""
    unit = own_unit("<b>さじ</b>")
    record = add(api, name=name, unit=unit, dosage=scheduled(dose("morning", "2")), totalOverride="10")
    notify(server, next_dose(api, record), next_dose(api, record) + timedelta(days=1))
    mails = [mail for mail in smtp.mails if mail.recipients == ["html@mail.test"]]
    assert [name in mail.text for mail in mails] == [True] * 3
    for mail in mails:
        shown = HtmlText(mail.html)
        assert name in shown.texts and any("<b>さじ</b>" in text for text in shown.texts)
        assert shown.images == ["cid:icon@medoteh"]
        assert not shown.tags & {"b", "a", "link", "script", "iframe", "form"}
        assert not shown.attributes & {"href", "onerror", "background"} and "url(" not in mail.html


@pytest.mark.parametrize(("appearance", "mode"), [("system", "light"), ("light", "light"), ("dark", "dark")])
def test_icon_is_sent_inside_the_mail(server: Server, smtp: FakeSmtp, appearance: str, mode: str) -> None:
    """受け取る人のテーマのアイコンを、メールの中に 1 つだけ入れる（ADR-0021）。"""
    name = f"icon{appearance}"
    api = notified_member(server, smtp, name)
    chosen = {"theme": "kompeito", "appearance": appearance, "accountLayout": "grouped"}
    assert api("put", "/account/display", chosen).status_code == 204
    notify(server, next_dose(api, add(api, dosage=scheduled(dose("morning")))))
    [mail] = [mail for mail in smtp.mails if mail.recipients == [f"{name}@mail.test"]]
    [image] = [part for part in mail.message.walk() if part.get_content_maintype() not in {"multipart", "text"}]
    assert image["Content-ID"] == "<icon@medoteh>" and image.get_content_disposition() == "inline"
    assert image.get_content() == (ROOT / f"public/icons/kompeito-mail-{mode}.png").read_bytes()


def test_low_stock_is_sent_when_it_runs_low(server: Server, smtp: FakeSmtp) -> None:
    """飲んで減り、決めた日数になったときに 1 回だけ知らせる。数え直すと、また知らせる（R-35a）。"""
    api = notified_member(server, smtp, "low", doses=False)
    many = add(api, name="減る薬", dosage=scheduled(dose("morning")), totalOverride="5")
    # 初めから少ない薬は、知らせない。
    add(api, name="少ない薬", dosage=scheduled(dose("morning")), totalOverride="3")
    first = next_dose(api, many)
    days = [first + timedelta(days=count) for count in range(4)]
    notify(server, days[0])
    assert received(smtp, "low") == []
    notify(server, days[1], days[1] + MINUTE, days[2])
    [(subject, text)] = received(smtp, "low")
    assert subject == "残りが少ない薬があります"
    assert "・減る薬　残り 3 錠（3 日分）" in text and "少ない薬　" not in text

    item = many["medications"][0]["id"]
    api("put", "/medications/{id}/stock", {"amount": "4", "firstDoseAt": None}, id=item)
    notify(server, days[3])
    assert len(received(smtp, "low")) == 2


def test_doses_already_answered_are_not_sent(server: Server, smtp: FakeSmtp) -> None:
    """早く飲んだ回、やめた薬、ごみ箱の記録は知らせない。送り直す間に飲んだ回も、知らせない。"""
    api = notified_member(server, smtp, "answered")
    # 早く「飲んだ」を押すには、今日の回が残っている必要がある。0 時台は、まだ前の日に数える（R-11）。
    move_to_noon(api)
    assert api("put", "/account/stock", {"manual": True, "overdueMinutes": 120}).status_code == 204
    taken, stopped, trashed = (add(api, name=name) for name in ("飲んだ薬", "やめた薬", "消した薬"))
    first = next_dose(api, taken)

    def press(record: dict[str, Any]) -> None:
        """「飲んだ」を押す。"""
        today = api("get", "/today").json()["doses"]
        item = record["medications"][0]["id"]
        [found] = [
            one for one in today if one["medication"]["id"] == item and datetime.fromisoformat(one["at"]) == first
        ]
        pressed = {"medicationId": item, "key": found["key"], "at": found["at"]}
        assert api("post", "/doses", {"doses": [pressed]}).status_code == 204

    stop = {"status": "stopped", "reason": "doctor", "switchedTo": None}
    api("put", "/medications/{id}/status", stop, id=stopped["medications"][0]["id"])
    api("delete", "/prescriptions/{id}", id=trashed["id"])
    press(taken)
    notify(server, first)
    assert received(smtp, "answered") == []

    late = add(api, name="後で飲んだ薬")
    smtp.refusals["MAIL"] = "451 try later"
    notify(server, first)
    press(late)
    smtp.refusals.clear()
    notify(server, first + 5 * MINUTE)
    assert received(smtp, "answered") == []


def test_retry_until_an_hour(server: Server, smtp: FakeSmtp) -> None:
    """送れなければ、間隔を空けて送り直す。60 分を過ぎたら送らない。残量は、送れなくても減る（R-36）。"""
    # つないだ回数を数えるので、ほかのテストの利用者には送らないようにする。
    server.container.sql("update notification_settings set enabled_at = null")
    api = notified_member(server, smtp, "retry")
    record = add(api)
    first = next_dose(api, record)
    smtp.refusals["AUTH"] = "535 no"
    notify(server, first, first + 0.5 * MINUTE)
    assert smtp.connections == 1
    assert stock_of(api, record)["amount"] == "13"
    assert api("get", "/account/notifications").json()["lastResult"]["failure"] == "unauthorized"
    notify(server, first + MINUTE, first + 2 * MINUTE)
    assert smtp.connections == 2
    smtp.refusals.clear()
    notify(server, first + 6 * MINUTE)
    assert len(received(smtp, "retry")) == 1
    assert api("get", "/account/notifications").json()["lastResult"]["failure"] is None

    second = next_dose(api, record)
    smtp.refusals["AUTH"] = "535 no"
    notify(server, second)
    smtp.refusals.clear()
    notify(server, second + 61 * MINUTE)
    assert len(received(smtp, "retry")) == 1


def test_old_doses_are_not_sent_after_a_stop(server: Server, smtp: FakeSmtp) -> None:
    """止まっていた間の服薬は残量にすべて入れ、メールは 60 分以内のものだけを送る（R-36）。"""
    api = notified_member(server, smtp, "stopped", lowStock=False)
    record = add(api, dosage=scheduled(dose("morning")))
    first = next_dose(api, record)
    notify(server, first + timedelta(days=3, minutes=30))
    assert stock_of(api, record)["amount"] == "3"
    assert len(received(smtp, "stopped")) == 1


def test_off_stops_only_the_mail(server: Server, smtp: FakeSmtp) -> None:
    """OFF では送らず、残量だけが減る（R-32）。ON にする前の回は、後から知らせない。"""
    api = notified_member(server, smtp, "off", enabled=False)
    record = add(api)
    first = next_dose(api, record)
    notify(server, first)
    assert stock_of(api, record)["amount"] == "13" and received(smtp, "off") == []
    # ON にした時点を、その回の後にする。
    set_notifications(api, "off")
    enabled = "update notification_settings set enabled_at = ? where user_id = ?"
    after = int((first + 5 * MINUTE).timestamp() * 1000)
    server.container.sql(enabled, after, server.id_of("off"))
    notify(server, first + 10 * MINUTE)
    assert received(smtp, "off") == []
    # 種類ごとにも止められる。
    server.container.sql(enabled, 0, server.id_of("off"))
    set_notifications(api, "off", doses=False, lowStock=False)
    second = next_dose(api, record)
    notify(server, second, second + timedelta(days=5))
    assert received(smtp, "off") == []


def test_one_failure_does_not_stop_others(server: Server, smtp: FakeSmtp) -> None:
    """1 人のメールサーバーにつなげなくても、ほかの人には届く。"""
    broken = notified_member(server, smtp, "broken")
    broken("put", "/account/notifications/smtp", smtp_input(smtp, port=1))
    healthy = notified_member(server, smtp, "healthy")
    add(broken)
    first = next_dose(healthy, add(healthy))
    notify(server, first)
    assert len(received(smtp, "healthy")) == 1 and received(smtp, "broken") == []


def test_notifications_disappear_with_the_record(server: Server, smtp: FakeSmtp) -> None:
    """記録とアカウントを完全に消すと、通知の記録も消える。"""
    api = notified_member(server, smtp, "purged")
    record = add(api, dosage=scheduled(dose("morning")), totalOverride="4")
    notify(server, next_dose(api, record))
    user = server.id_of("purged")
    count = f"select kind, count(*) as n from notifications where user_id = {user} group by kind order by kind"
    assert query(server.container, count) == [{"kind": "doses", "n": 1}, {"kind": "low_stock", "n": 1}]
    api("delete", "/prescriptions/{id}", id=record["id"])
    assert api("delete", "/trash/{id}", id=record["id"]).status_code == 204
    assert query(server.container, count) == [{"kind": "doses", "n": 1}]

    assert log_in(server.connect(), "purged").status_code == 204
    assert api("delete", "/account").status_code == 204
    server.container.sql("update users set deleted_at = 1 where id = ?", user)
    purge = (
        "Promise.all(['db/client.ts', 'services/purge.ts'].map((file) => import('/app/src/server/' + file)))"
        ".then(([{ getDatabase }, { purgeExpired }]) => purgeExpired(getDatabase()))"
    )
    docker("exec", server.container.id, "node", "-e", purge)
    for table in ("notifications", "notification_settings", "smtp_settings"):
        assert query(server.container, f"select * from {table} where user_id = {user}") == []


def test_account_actions_are_sent(server: Server, smtp: FakeSmtp) -> None:
    """ログインと、認証や権限の変更を、まとめて知らせる。OFF なら残さない（S-12）。"""
    api = notified_member(server, smtp, "watched")
    silent = notified_member(server, smtp, "silent", enabled=False)
    for name in ("watched", "silent"):
        assert log_in(server.connect(), name).status_code == 204
    assert log_in(server.connect(), "watched", "wrong password here").status_code == 403
    user = server.id_of("watched")
    assert server.admin("patch", "/users/{id}", {"isAdmin": True}, id=user).status_code == 204
    now = clock.now()
    notify(server, now, now + 10 * MINUTE)
    [(subject, text)] = received(smtp, "watched")
    assert subject == "アカウントが操作されました"
    assert " ログイン / " in text and " 管理者にした（管理者による操作） / " in text
    assert "ログインの失敗" not in text and "198.51." in text
    assert received(smtp, "silent") == []
    assert silent("get", "/account/notifications").json()["lastResult"] is None

    # 停止と削除も、止まった後に知らせる。薬のことは、もう知らせない。
    record = add(api)
    smtp.mails.clear()
    first = next_dose(api, record)
    assert server.admin("patch", "/users/{id}", {"isAdmin": False, "disabled": True}, id=user).status_code == 204
    notify(server, max(first, clock.now()))
    [(subject, text)] = received(smtp, "watched")
    assert "アカウントの停止（管理者による操作）" in text


def test_tick_sends_mail(start_container: Callable[..., Container], smtp_arguments: list[str], smtp: FakeSmtp) -> None:
    """本物の定期処理も、反映と一緒に送る。"""
    options = ["-e", "MEDOTEH_TICK_INTERVAL_SECONDS=1", "-e", "MEDOTEH_PASSWORD_RESET=recovery-code"]
    server = set_up(start_container(*smtp_arguments, *options))
    api = notified_member(server, smtp, "ticking")
    assert api("post", "/account/recovery-code").status_code == 200
    deadline = time.monotonic() + 10
    while not received(smtp, "ticking") and time.monotonic() < deadline:
        time.sleep(0.1)
    [(_, text)] = received(smtp, "ticking")
    assert "復旧コードの作成" in text
