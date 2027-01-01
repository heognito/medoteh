"""共有された薬の知らせのテスト（R-35c、ADR-0019）。

持ち主の許可と、受ける人の ON の、どちらが欠けても送らないことを確かめる。メールは偽のメールサーバーで受け取る。
"""

from datetime import datetime, timedelta
from typing import Any

import pytest

import clock
from conftest import Server
from contract import Api
from data import dose, scheduled
from smtp import FakeSmtp
from test_notification_settings import smtp_input
from test_notifications import MINUTE, local_time, notified_member, notify, received, set_notifications
from test_shares import give, pair, share
from test_stock import add, next_dose
from test_taken_doses import doses_of, noon_member, press

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

MAILED = {"items": ["schedule", "stock"], "mail": "with_names"}
NOT_ALLOWED = {**MAILED, "mail": "none"}
MORNING = scheduled(dose("morning"))


@pytest.fixture(scope="module")
def server(mail_server: Server) -> Server:
    """偽のメールサーバーに届く、サーバー。"""
    return mail_server


def mails_of(viewer: Api) -> list[dict[str, Any]]:
    """受けた共有ごとの、知らせの状態。"""
    return [one for handbook in viewer("get", "/handbooks").json()["handbooks"] for one in handbook["mails"]]


def switch(viewer: Api, owner_id: int, grant: int, enabled: bool = True) -> int:
    """受けた共有の知らせを切り替え、応答のステータスを返す。"""
    return viewer("put", "/handbooks/{id}/mail", {"share": grant, "enabled": enabled}, id=owner_id).status_code


def stops_of(viewer: Api) -> list[str]:
    """知らせが止まったことを伝える、持ち主の名前。"""
    return [one["name"] for one in viewer("get", "/handbooks").json()["mailStops"]]


def test_both_must_agree(server: Server) -> None:
    """初めはどちらも OFF。許可がなければ ON にできず、許可されても、自分で ON にするまで始まらない。"""
    owner, viewer, owner_id = pair(server, "agree")
    grant = give(owner, "agree-viewer", items=["schedule"])
    [state] = mails_of(viewer)
    assert (state["id"], state["allowed"], state["named"], state["enabled"]) == (grant, False, False, False)
    assert switch(viewer, owner_id, grant) == 403
    for mail, named in (("without_names", False), ("with_names", True)):
        assert owner("put", "/shares/{id}", share(items=["schedule"], mail=mail), id=grant).status_code == 204
        [state] = mails_of(viewer)
        assert (state["allowed"], state["named"], state["enabled"]) == (True, named, False)
    assert switch(viewer, owner_id, grant) == 204
    assert mails_of(viewer)[0]["enabled"]
    # 自分で OFF にしたときは、止まったことを知らせない。
    assert switch(viewer, owner_id, grant, enabled=False) == 204
    assert not mails_of(viewer)[0]["enabled"] and stops_of(viewer) == []


def test_nobody_else_can_switch(server: Server) -> None:
    """持ち主も、ほかの人も、受けた人の代わりに切り替えられない。ほかの共有も指せない。"""
    owner, viewer, owner_id = pair(server, "switcher")
    other, stranger, other_id = pair(server, "switcher-other")
    grant = give(owner, "switcher-viewer", **MAILED)
    foreign = give(other, "switcher-other-viewer", **MAILED)
    for api in (owner, other, stranger, server.admin):
        assert switch(api, owner_id, grant) == 404
        assert switch(api, owner_id, grant, enabled=False) == 404
    assert switch(viewer, owner_id, foreign) == 404 and switch(viewer, other_id, foreign) == 404
    assert switch(viewer, other_id, grant) == 404
    assert [one["enabled"] for one in (*mails_of(viewer), *mails_of(stranger))] == [False, False]
    # 誰が ON にしているかを、持ち主に伝えない。
    assert switch(viewer, owner_id, grant) == 204
    [shown] = owner("get", "/shares").json()["shares"]
    assert shown["mail"] == "with_names" and not {"mailedSince", "enabled"} & shown.keys()


def test_revoking_turns_off_and_tells(server: Server) -> None:
    """許可を取り消すと OFF に戻り、止まったことが残る。もう一度許可しても、勝手に再開しない。"""
    owner, viewer, owner_id = pair(server, "revoked")
    grant = give(owner, "revoked-viewer", **MAILED)
    viewer("put", "/handbooks/{id}", {"name": "母"}, id=owner_id)
    assert switch(viewer, owner_id, grant) == 204
    # 名前の許可だけの取り消しと、許可に関わらない変更では、止めない。
    owner("put", "/shares/{id}", share(**{**MAILED, "mail": "without_names"}), id=grant)
    assert mails_of(viewer)[0]["enabled"] and stops_of(viewer) == []

    owner("put", "/shares/{id}", share(**NOT_ALLOWED), id=grant)
    assert (mails_of(viewer)[0]["enabled"], stops_of(viewer)) == (False, ["母"])
    owner("put", "/shares/{id}", share(**MAILED), id=grant)
    assert (mails_of(viewer)[0]["enabled"], stops_of(viewer)) == (False, ["母"])
    # 自分で ON に戻せば、止まった知らせは要らなくなる。
    assert switch(viewer, owner_id, grant) == 204
    assert stops_of(viewer) == []


def test_ended_shares_are_told(server: Server) -> None:
    """共有をやめても、期限が過ぎても、止まったことが分かる。確かめたら消え、ほかの人には消せない。"""
    owner, viewer, owner_id = pair(server, "ended")
    unused = give(owner, "ended-viewer", **MAILED)
    grant = give(owner, "ended-viewer", **MAILED)
    viewer("put", "/handbooks/{id}", {"name": "父"}, id=owner_id)
    assert switch(viewer, owner_id, grant) == 204
    # ON にしていない共有がなくなっても、知らせない。
    owner("delete", "/shares/{id}", id=unused)
    assert stops_of(viewer) == []
    owner("delete", "/shares/{id}", id=grant)
    # 共有が 1 つも残らず、表示名が消えた後でも、誰のことかが分かる。
    assert viewer("get", "/handbooks").json()["handbooks"] == [] and stops_of(viewer) == ["父"]

    [stop] = viewer("get", "/handbooks").json()["mailStops"]
    assert stop["stoppedAt"] <= clock.now().isoformat()
    for api in (owner, server.admin):
        assert api("delete", "/mail-stops/{id}", id=stop["id"]).status_code == 404
    assert viewer("delete", "/mail-stops/{id}", id=stop["id"]).status_code == 204
    assert stops_of(viewer) == []
    assert viewer("delete", "/mail-stops/{id}", id=stop["id"]).status_code == 404

    expiring = give(owner, "ended-viewer", **MAILED)
    assert switch(viewer, owner_id, expiring) == 204
    past = f"{clock.now() - timedelta(days=2):%Y-%m-%d}"
    owner("put", "/shares/{id}", share(**MAILED, expiresOn=past), id=expiring)
    assert stops_of(viewer) == ["ended"]
    # 期限を延ばしても、勝手に再開しない。
    owner("put", "/shares/{id}", share(**MAILED), id=expiring)
    assert not mails_of(viewer)[0]["enabled"]


def test_leaving_is_not_told(server: Server) -> None:
    """自分から共有を外したときは、止まったことを知らせない。"""
    owner, viewer, owner_id = pair(server, "leaver")
    assert switch(viewer, owner_id, give(owner, "leaver-viewer", **MAILED)) == 204
    assert viewer("delete", "/handbooks/{id}", id=owner_id).status_code == 204
    assert viewer("get", "/handbooks").json() == {"handbooks": [], "mailStops": []}


def mailed_pair(server: Server, smtp: FakeSmtp, name: str, **changes: Any) -> tuple[Api, Api, int]:
    """持ち主と、メールを受け取る相手と、持ち主の ID を返す。相手のログイン名は `<name>-viewer` とする。"""
    owner = server.member(name)
    return owner, notified_member(server, smtp, f"{name}-viewer", **changes), server.id_of(name)


def give_mailed(owner: Api, viewer: Api, owner_id: int, name: str, **changes: Any) -> int:
    """知らせを許可した共有を作り、相手が ON にする。"""
    grant = give(owner, f"{name}-viewer", **{**MAILED, **changes})
    assert switch(viewer, owner_id, grant) == 204
    return grant


def test_dose_mail_is_separate_and_named(server: Server, smtp: FakeSmtp) -> None:
    """自分の薬とは別の 1 通で、件名と本文に表示名を書く。持ち主には送らない。件名に薬の名前は入れない。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "mail")
    record = add(owner, name="母の薬", dosage=MORNING)
    add(viewer, name="自分の薬", dosage=MORNING)
    give_mailed(owner, viewer, owner_id, "mail")
    viewer("put", "/handbooks/{id}", {"name": "母"}, id=owner_id)
    first = next_dose(owner, record)
    notify(server, first - MINUTE)
    assert received(smtp, "mail-viewer") == []
    notify(server, first, first + MINUTE)
    mails = dict(received(smtp, "mail-viewer"))
    assert len(received(smtp, "mail-viewer")) == 2
    own, shared = (mails[f"{prefix}{local_time(first)} のお薬の時間です"] for prefix in ("", "母 の手帳: "))
    assert "自分の薬" in own and "母" not in own
    assert "母 の手帳" in shared and "・母の薬　1 錠" in shared and "自分の薬" not in shared
    # 同じ場所にいるので、時刻の断りは要らない。
    assert "いる場所" not in shared
    assert received(smtp, "mail") == []


def test_nothing_is_sent_without_both(server: Server, smtp: FakeSmtp) -> None:
    """許可だけ、見えるだけ、相手の通知が OFF、のどれでも送らない。ON にする前の回も、後から送らない。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "missing", lowStock=False)
    record = add(owner, name="秘密の薬", dosage=MORNING)
    times = [next_dose(owner, record) + timedelta(days=day) for day in range(5)]
    seen_only = give(owner, "missing-viewer", **NOT_ALLOWED)
    allowed = give(owner, "missing-viewer", **MAILED)
    notify(server, times[0])
    assert received(smtp, "missing-viewer") == []

    assert switch(viewer, owner_id, allowed) == 204
    # ON にした時点を、その回の後にする。
    since = int((times[1] + 5 * MINUTE).timestamp() * 1000)
    server.container.sql("update share_grants set mailed_since = ? where id = ?", since, allowed)
    notify(server, times[1], times[1] + 10 * MINUTE)
    assert received(smtp, "missing-viewer") == []
    notify(server, times[2])
    assert len(received(smtp, "missing-viewer")) == 1

    # 画面で見える共有が残っていても、ON にした共有がなければ送らない。
    smtp.mails.clear()
    assert switch(viewer, owner_id, allowed, enabled=False) == 204
    notify(server, times[3])
    assert mails_of(viewer)[0]["id"] == seen_only
    assert switch(viewer, owner_id, allowed) == 204
    set_notifications(viewer, "missing-viewer", enabled=False)
    notify(server, times[4])
    assert received(smtp, "missing-viewer") == []


def test_permission_is_checked_again_before_sending(server: Server, smtp: FakeSmtp) -> None:
    """送り直しを待つ間に許可を取り消されたら、薬のメールは送らず、止まったことだけを知らせる。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "retried", lowStock=False)
    record = add(owner, name="秘密の薬", dosage=MORNING)
    grant = give_mailed(owner, viewer, owner_id, "retried")
    first = next_dose(owner, record)
    smtp.refusals["MAIL"] = "451 try later"
    notify(server, first)
    owner("put", "/shares/{id}", share(**NOT_ALLOWED), id=grant)
    smtp.refusals.clear()
    notify(server, first + 5 * MINUTE, first + timedelta(days=1))
    [(subject, text)] = received(smtp, "retried-viewer")
    assert "止まりました" in subject and "・retried の手帳" in text
    assert not any("秘密の薬" in mail.text + mail.html for mail in smtp.mails)


def test_stop_mail_is_skipped_when_seen(server: Server, smtp: FakeSmtp) -> None:
    """画面で確かめた後には、止まったことのメールを送らない。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "noticed")
    owner("delete", "/shares/{id}", id=give_mailed(owner, viewer, owner_id, "noticed"))
    [stop] = viewer("get", "/handbooks").json()["mailStops"]
    assert viewer("delete", "/mail-stops/{id}", id=stop["id"]).status_code == 204
    notify(server, clock.now() + MINUTE)
    assert received(smtp, "noticed-viewer") == []


@pytest.mark.parametrize("cause", ["expired", "disabled", "deleted"])
def test_ending_by_itself_is_told(server: Server, smtp: FakeSmtp, cause: str) -> None:
    """期限が過ぎたときも、持ち主のアカウントが使えなくなったときも、薬は送らず、止まったことを 1 回だけ知らせる。"""
    name = f"ending-{cause}"
    owner, viewer, owner_id = mailed_pair(server, smtp, name, lowStock=False)
    record = add(owner, name="秘密の薬", dosage=MORNING)
    today = f"{clock.now() + timedelta(hours=9):%Y-%m-%d}"
    give_mailed(owner, viewer, owner_id, name, expiresOn=today if cause == "expired" else None)
    if cause == "disabled":
        server.admin("patch", "/users/{id}", {"disabled": True}, id=owner_id)
    if cause == "deleted":
        server.admin("delete", "/users/{id}", id=owner_id)
    # 期限の次の日より後の回。
    first = next_dose(owner, record) if cause == "expired" else clock.now() + timedelta(hours=1)
    notify(server, first + timedelta(days=1), first + timedelta(days=2))
    mails = received(smtp, f"{name}-viewer")
    assert [subject for subject, _ in mails] == ["共有された薬の知らせが止まりました"]
    assert "秘密の薬" not in mails[0][1] and stops_of(viewer) == [name]


def test_names_need_both_permissions(server: Server, smtp: FakeSmtp) -> None:
    """薬の名前は、持ち主が許し、受け取る人も隠していないときだけ載せる。許しのない薬は、数だけを書く。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "names", lowStock=False)
    named = add(owner, name="載せる薬", dosage=MORNING)
    add(owner, name="伏せる薬", dosage=MORNING)
    first = next_dose(owner, named)
    some = {"whole": False, "prescriptionIds": [named["id"]]}
    whole = give_mailed(owner, viewer, owner_id, "names", mail="without_names")
    notify(server, first)
    [(_, text)] = received(smtp, "names-viewer")
    assert "2 種類" in text and "names の手帳" in text
    # 名前を許す共有を重ねると、その範囲の薬だけに名前が付く。同じ薬は 1 回だけ載せる。
    give_mailed(owner, viewer, owner_id, "names", **some)
    notify(server, first + timedelta(days=1))
    text = received(smtp, "names-viewer")[1][1]
    assert text.count("載せる薬") == 1 and "・名前を伏せた薬 1 種類" in text
    set_notifications(viewer, "names-viewer", lowStock=False, hideNames=True)
    notify(server, first + timedelta(days=2))
    assert "載せる薬" not in received(smtp, "names-viewer")[2][1]
    assert not any("伏せる薬" in mail.subject + mail.text + mail.html for mail in smtp.mails)
    # 全体の知らせを OFF にすると、選ばれた薬だけになる。
    set_notifications(viewer, "names-viewer", lowStock=False)
    assert switch(viewer, owner_id, whole, enabled=False) == 204
    notify(server, first + timedelta(days=3))
    text = received(smtp, "names-viewer")[3][1]
    assert "載せる薬" in text and "種類" not in text


def test_answered_doses_are_not_sent(server: Server, smtp: FakeSmtp) -> None:
    """持ち主が早く「飲んだ」を押した回、やめた薬、ごみ箱に入れた記録は知らせない。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "gone", lowStock=False)
    stopped, trashed, kept = (add(owner, name=name, dosage=MORNING) for name in ("やめた薬", "消した薬", "続ける薬"))
    give_mailed(owner, viewer, owner_id, "gone")
    stop = {"status": "stopped", "reason": "doctor", "switchedTo": None}
    owner("put", "/medications/{id}/status", stop, id=stopped["medications"][0]["id"])
    owner("delete", "/prescriptions/{id}", id=trashed["id"])
    notify(server, next_dose(owner, kept))
    [(_, text)] = received(smtp, "gone-viewer")
    assert "続ける薬" in text and "やめた薬" not in text and "消した薬" not in text

    early, early_viewer = noon_member(server, "early"), notified_member(server, smtp, "early-viewer")
    record = add(early, name="早く飲んだ薬")
    give_mailed(early, early_viewer, server.id_of("early"), "early")
    evening = doses_of(early, record)["slot:evening"]
    press(early, evening)
    notify(server, datetime.fromisoformat(evening["at"]))
    assert received(smtp, "early-viewer") == []


def test_low_stock_uses_the_viewer_settings(server: Server, smtp: FakeSmtp) -> None:
    """残量は、受け取る人の日数で、人ごとに 1 回ずつ知らせる。残量を見せない共有では知らせない。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "stock", doses=False, lowStockDays=5)
    other = notified_member(server, smtp, "stock-other", doses=False, lowStockDays=5)
    set_notifications(owner, "stock", doses=False, lowStockDays=3)
    record = add(owner, name="減る薬", dosage=MORNING, totalOverride="7")
    give_mailed(owner, viewer, owner_id, "stock")
    # 残量は見えるが、知らせを許した共有には入っていない。
    give(owner, "stock-other", items=["stock"])
    assert switch(other, owner_id, give(owner, "stock-other", items=["schedule"], mail="with_names")) == 204
    first = next_dose(owner, record)
    days = [first + timedelta(days=day) for day in range(5)]
    notify(server, days[0])
    assert received(smtp, "stock-viewer") == []
    notify(server, days[1], days[2])
    [(subject, text)] = received(smtp, "stock-viewer")
    assert subject == "stock の手帳: 残りが少ない薬があります" and "・減る薬　残り 5 錠（5 日分）" in text
    # 相手に知らせた後でも、持ち主には持ち主の日数で知らせる。
    owner("put", "/account/notifications/smtp", smtp_input(smtp))
    notify(server, days[3], days[4])
    assert [subject for subject, _ in received(smtp, "stock")] == ["残りが少ない薬があります"]
    assert len(received(smtp, "stock-viewer")) == 1 and received(smtp, "stock-other") == []


def test_time_is_the_owners(server: Server, smtp: FakeSmtp) -> None:
    """時刻は持ち主のいる場所の時計で書き、受け取る人と違うときは、そう断る。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "abroad", lowStock=False)
    owner("put", "/account/time-zone", {"name": "America/New_York", "auto": False})
    record = add(owner, dosage=MORNING)
    give_mailed(owner, viewer, owner_id, "abroad")
    notify(server, next_dose(owner, record))
    [(subject, text)] = received(smtp, "abroad-viewer")
    assert "8:00" in subject and "時刻は、abroad のいる場所のものです。" in text


def test_display_name_cannot_break_the_mail(server: Server, smtp: FakeSmtp) -> None:
    """表示名に改行や HTML を入れても、ヘッダーを足したり、タグとして働かせたりできない（S-32）。"""
    owner, viewer, owner_id = mailed_pair(server, smtp, "inject", lowStock=False)
    record = add(owner, dosage=MORNING)
    give_mailed(owner, viewer, owner_id, "inject")
    wrong = "母\r\nBcc: evil@mail.test\r\n\r\n<b>x"
    assert viewer("put", "/handbooks/{id}", {"name": wrong}, id=owner_id).status_code == 204
    notify(server, next_dose(owner, record))
    [mail] = [one for one in smtp.mails if one.recipients == ["inject-viewer@mail.test"]]
    assert mail.message["Bcc"] is None and "母 Bcc: evil@mail.test <b>x の手帳" in mail.subject
    assert "<b>x" not in mail.html
