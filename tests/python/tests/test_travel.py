"""タイムゾーンが変わったときの服用のテスト（R-52d、ADR-0015）。

今が決まった時刻になる地域へ移り、どの時刻に実行しても同じ結果にする。
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any

import clock
from conftest import Server
from contract import Api
from data import dose, scheduled
from test_manual_stock import amounts, set_manual
from test_stock import add, item_of, next_dose, query, rewind, settle, stock_of
from test_taken_doses import doses_of, press
from test_today import today

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES


def offset_at(hour: int) -> int:
    """今が `hour` 時台になる地域の、UTC との差（時間）。2 時間西へ移っても、地域の名前がある範囲（-12 から）に収める。"""
    return (hour - clock.now().hour + 10) % 24 - 10


def zone_name(offset: int) -> str:
    """UTC との差が `offset` 時間の地域の名前。`Etc/GMT` の名前では、符号が逆になる。"""
    return f"Etc/GMT{-offset:+d}" if offset else "Etc/GMT"


def move(api: Api, offset: int) -> None:
    """UTC との差が `offset` 時間の地域に移る。"""
    body = {"name": zone_name(offset), "auto": False}
    assert api("put", "/account/time-zone", body).status_code == 204


def fix(api: Api, record: dict[str, Any], zone: Any) -> int:
    """記録の最初の薬を飲む地域を決め、ステータスを返す。"""
    return api("put", "/medications/{id}/time-zone", {"timeZone": zone}, id=record["medications"][0]["id"]).status_code


def hour_in(at: datetime, offset: int) -> int:
    """UTC との差が `offset` 時間の地域での時刻。"""
    return at.astimezone(timezone(timedelta(hours=offset))).hour


def test_medication_keeps_its_original_time(server: Server) -> None:
    """「元の場所の時刻のまま」の薬は、移った後も同じ時点に飲む。ほかの薬は、現地の同じ時刻に飲む。"""
    api = server.member("travel-fixed")
    home = offset_at(9)
    move(api, home)
    kept, following = add(api, name="元の時刻"), add(api, name="現地の時刻")
    assert item_of(api, kept)["fixedTimeZone"] is None
    before = next_dose(api, kept)
    assert hour_in(before, home) == 19
    assert fix(api, kept, zone_name(home)) == 204
    away = home - 2
    move(api, away)
    assert item_of(api, kept)["fixedTimeZone"] == zone_name(home)
    assert next_dose(api, kept) == before
    # 移った先は 7 時台なので、朝の回がこれから来る。
    assert hour_in(next_dose(api, following), away) == 8

    # 元の場所の 19:00 は、今いる場所では 17:00 になる。
    shown = [one for one in today(api)["doses"] if one["medication"]["name"] == "元の時刻"]
    assert [datetime.fromisoformat(one["at"]) for one in shown] == [before]
    settle(server, before)
    assert (stock_of(api, kept)["amount"], stock_of(api, following)["amount"]) == ("13", "13")
    item = kept["medications"][0]["id"]
    recorded = "select time_zone from dose_events join dose_schedules s on s.id = schedule_id where medication_id ="
    assert query(server.container, f"{recorded} {item}") == [{"time_zone": zone_name(home)}]
    # 同じ回を、もう一度は数えない。
    assert next_dose(api, kept) == before + timedelta(hours=13)

    # 今の場所の時刻に戻すと、2 時間後にまた夕の回が来るので、飲むかを聞く。
    assert fix(api, kept, None) == 204
    [question] = waiting(api, kept)
    assert datetime.fromisoformat(question["at"]) == before + timedelta(hours=2) == next_dose(api, following)


def test_days_follow_the_place_of_the_user(server: Server) -> None:
    """元の場所の朝が、今いる場所の前の日になっても、今いる場所の日付の回として「今日」に出す。"""
    api = server.member("travel-days")
    # 今は、元の場所の 22 時台で、今いる場所の 10 時台になる。元の場所の明日の 8:00 は、今日の 20:00 に当たる。
    home = offset_at(22)
    away = home - 12 if home >= 0 else home + 12
    move(api, away)
    record = add(api, dosage=scheduled(dose("morning")))
    assert fix(api, record, zone_name(home)) == 204
    [shown] = today(api)["doses"]
    assert hour_in(datetime.fromisoformat(shown["at"]), away) == 20
    settle(server, clock.now() + timedelta(hours=11))
    [recorded] = today(api)["doses"]
    assert (recorded["at"], stock_of(api, record)["amount"]) == (shown["at"], "6")


def test_move_is_remembered(server: Server) -> None:
    """時差のある場所へ移ると、前にいた場所を覚え、その日の間は案内する。時刻が変わらなければ案内しない。"""
    api = server.member("travel-notice")

    def zone(name: str) -> dict[str, Any]:
        assert api("put", "/account/time-zone", {"name": name, "auto": False}).status_code == 204
        return api("get", "/session").json()["user"]["timeZone"]

    record = add(api)
    # 名前が違っても、時計は同じ時刻を指す。
    assert (zone("Asia/Seoul")["previous"], today(api)["timesMoved"]) == (None, False)
    assert (zone("Asia/Dubai")["previous"], today(api)["timesMoved"]) == ("Asia/Seoul", True)
    assert (zone("Asia/Dubai")["previous"], today(api)["timesMoved"]) == ("Asia/Seoul", True)
    # 時刻の変わる薬がなければ、案内しない。
    assert fix(api, record, "Asia/Tokyo") == 204
    assert not today(api)["timesMoved"]
    assert fix(api, record, None) == 204
    assert today(api)["timesMoved"]
    server.container.sql("update users set time_zone_changed_at = time_zone_changed_at - ?", 26 * 3_600_000)
    assert not today(api)["timesMoved"]


def evening_member(server: Server, name: str) -> tuple[Api, int]:
    """今が 20 時台の地域にいる利用者と、その地域の UTC との差。2 時間西へ移ると、夕の回（19:00）がもう一度来る。"""
    api = server.member(name)
    home = offset_at(20)
    move(api, home)
    return api, home


def add_since_yesterday(server: Server, api: Api, **changes: Any) -> dict[str, Any]:
    """昨日の今から数えていた薬を作る。今日の朝と夕が減っている。"""
    record = add(api, **changes)
    rewind(server, record, days=1)
    entries = "update stock_entries set created_at = created_at - 86400000 where medication_id = ?"
    server.container.sql(entries, record["medications"][0]["id"])
    settle(server, clock.now())
    return record


def waiting(api: Api, record: dict[str, Any]) -> list[dict[str, Any]]:
    """飲むかを聞いている回を返す。「今日」と記録の画面で、同じ内容になることも確かめる。"""
    stock = stock_of(api, record)
    item = record["medications"][0]["id"]
    shown = [one["stock"] for one in today(api)["closeDoses"] if one["medication"]["id"] == item]
    assert shown == ([stock] if stock["waiting"] else [])
    return stock["waiting"]


def respond(api: Api, question: dict[str, Any], choice: str) -> int:
    """飲むかに答え、ステータスを返す。`choice` は `take` か `skip`。"""
    return api("put", "/doses/{id}", {"answer": choice}, id=question["id"]).status_code


def pass_time(server: Server, question: dict[str, Any]) -> None:
    """聞いている回の時刻が、1 分前に過ぎた状態にする。"""
    at = int(clock.now().timestamp() * 1000) - 60_000
    server.container.sql("update dose_events set scheduled_at = ? where id = ?", at, question["id"])


def test_close_dose_is_not_taken_by_itself(server: Server) -> None:
    """移った後の最初の回が前の回と近すぎれば、答えるまで減らさない。その後の回は、いつもどおり減る。"""
    api, home = evening_member(server, "close-basic")
    record = add_since_yesterday(server, api)
    morning = add_since_yesterday(server, api, dosage=scheduled(dose("morning")))
    assert waiting(api, record) == []
    move(api, home - 2)
    [question] = waiting(api, record)
    at, previous = (datetime.fromisoformat(question[key]) for key in ("at", "previousAt"))
    assert (hour_in(at, home - 2), at - previous, question["amount"]) == (19, timedelta(hours=2), "1")
    # 朝だけの薬は、いつもの間隔に近いので聞かない。
    assert waiting(api, morning) == []
    [held] = [one for one in today(api)["doses"] if one["waiting"]]
    assert (held["at"], held["key"], held["takable"]) == (question["at"], "slot:evening", False)

    settle(server, at + timedelta(hours=14))
    assert stock_of(api, record)["amount"] == "11"
    assert waiting(api, record) == [question]


def test_answers_to_close_dose(server: Server) -> None:
    """時刻の前に「飲む」なら予定の時刻に、過ぎた後ならすぐに減る。「飲まない」なら減らず、その日のうちなら取り消せる。"""
    api, home = evening_member(server, "close-answers")
    stranger = server.member("close-stranger")
    early, late, skipped = (add_since_yesterday(server, api, name=name) for name in ("前", "後", "飲まない"))
    move(api, home - 2)
    questions = {name: waiting(api, one)[0] for name, one in (("e", early), ("l", late), ("s", skipped))}
    for client, status in ((stranger, 404), (server.admin, 404), (server.connect(), 401)):
        assert respond(client, questions["e"], "take") == status
    assert respond(api, questions["e"], "taken") == 400

    assert respond(api, questions["e"], "take") == 204
    assert (waiting(api, early), stock_of(api, early)["amount"]) == ([], "12")
    assert stock_of(api, early)["nextDoseAt"] == questions["e"]["at"]
    pass_time(server, questions["l"])
    with ThreadPoolExecutor(4) as pool:
        assert set(pool.map(lambda _: respond(api, questions["l"], "take"), range(4))) == {204}
    assert (waiting(api, late), stock_of(api, late)["amount"]) == ([], "11")
    assert respond(api, questions["l"], "skip") == 409

    assert respond(api, questions["s"], "skip") == 204
    assert respond(api, questions["s"], "skip") == 204
    assert respond(api, questions["s"], "take") == 409
    [shown] = [one for one in today(api)["doses"] if one["skipped"]]
    assert shown["skipped"] == {"id": questions["s"]["id"], "cancellable": True}
    assert api("delete", "/doses/{id}", id=questions["s"]["id"]).status_code == 204
    assert waiting(api, skipped) == [questions["s"]]
    assert respond(api, questions["s"], "skip") == 204

    settle(server, clock.now() + timedelta(hours=5))
    assert [stock_of(api, one)["amount"] for one in (early, late, skipped)] == ["11", "11", "12"]
    settle(server, clock.now() + timedelta(hours=16))
    assert [stock_of(api, one)["amount"] for one in (early, late, skipped)] == ["10", "10", "11"]


def test_close_dose_with_manual_stock(server: Server) -> None:
    """手動の管理が ON なら、「飲んだ」を押すことも答えになる。過ぎてから「飲んだ」と答えたら、両方の残量が減る。"""
    api, home = evening_member(server, "close-manual")
    set_manual(api)
    pressed, answered = add_since_yesterday(server, api, name="押す"), add_since_yesterday(server, api, name="答える")
    for record in (pressed, answered):
        stock = stock_of(api, record)
        body = {"answer": "taken", "doses": [one["id"] for one in stock["untaken"]]}
        api("put", "/medications/{id}/doses", body, id=record["medications"][0]["id"])
        # 今日の夕の回は、まだ押し忘れとみなされないことがある。
        press(api, *[one for one in doses_of(api, record).values() if one["takable"]])
        assert amounts(api, record) == ("12", "12")
    move(api, home - 2)
    questions = [waiting(api, record)[0] for record in (pressed, answered)]
    # 移った日には、前の場所の夕の回と、今の場所の夕の回が並ぶ。
    [held] = [one for one in today(api)["doses"] if one["waiting"] and one["medication"]["name"] == "押す"]
    assert press(api, held) == 204
    assert (waiting(api, pressed), amounts(api, pressed)) == ([], ("12", "11"))
    pass_time(server, questions[1])
    assert respond(api, questions[1], "take") == 204
    assert amounts(api, answered) == ("11", "11")
    settle(server, clock.now() + timedelta(hours=5))
    assert (amounts(api, pressed), amounts(api, answered)) == (("11", "11"), ("11", "11"))


def test_close_dose_follows_the_next_move(server: Server) -> None:
    """続けて移ると、前の場所で聞いた回は消える。元の場所の時刻のままにしても、近すぎる回だけを聞き直す。"""
    api, home = evening_member(server, "close-again")
    record = add_since_yesterday(server, api)
    move(api, home - 2)
    assert waiting(api, record)
    move(api, home)
    assert waiting(api, record) == []
    # 元の場所では、もう飲んだ夕の回は来ない。
    assert hour_in(next_dose(api, record), home) == 8
    assert fix(api, record, zone_name(home - 2)) == 204
    [question] = waiting(api, record)
    # もう移っても、固定した薬の時刻は変わらない。
    move(api, home - 1)
    assert waiting(api, record) == [question]
    assert fix(api, record, zone_name(home)) == 204
    assert waiting(api, record) == []
    settle(server, clock.now() + timedelta(hours=5))
    assert stock_of(api, record)["amount"] == "12"


def test_close_dose_of_paused_medication(server: Server) -> None:
    """やめている間は聞かず、再開したらまた聞く。その間に過ぎた回は聞かない。残量を数え直しても、これからの回は聞く。"""
    api, home = evening_member(server, "close-paused")
    record, passed = add_since_yesterday(server, api, name="続き"), add_since_yesterday(server, api, name="過ぎた")
    move(api, home - 2)
    questions = [waiting(api, one)[0] for one in (record, passed)]
    stop = {"status": "stopped", "reason": "other", "switchedTo": None}
    for one, question in zip((record, passed), questions, strict=True):
        item = one["medications"][0]["id"]
        assert api("put", "/medications/{id}/status", stop, id=item).status_code == 204
        assert waiting(api, one) == [] and respond(api, question, "take") == 409
    pass_time(server, questions[1])
    schedules = "update dose_schedules set settled_until = settled_until - 7200000 where medication_id = ?"
    server.container.sql(schedules, passed["medications"][0]["id"])
    for one in (record, passed):
        api("put", "/medications/{id}/status", {"status": "taking"}, id=one["medications"][0]["id"])
    assert (waiting(api, record), waiting(api, passed)) == (questions[:1], [])

    counted = {"amount": "20", "firstDoseAt": None}
    assert api("put", "/medications/{id}/stock", counted, id=record["medications"][0]["id"]).status_code == 204
    assert waiting(api, record) == questions[:1]
    settle(server, clock.now() + timedelta(hours=5))
    assert stock_of(api, record)["amount"] == "20"


def test_confirmation_can_be_turned_off(server: Server) -> None:
    """設定は初めは ON で、OFF にすると、近すぎる回も自動で減る。もう聞いている回は残る。"""
    api, home = evening_member(server, "close-off")

    def confirm(value: Any) -> int:
        return api("put", "/account/close-doses", {"confirm": value}).status_code

    def setting(one: Api) -> dict[str, bool]:
        return one("get", "/session").json()["user"]["closeDoses"]

    record = add_since_yesterday(server, api)
    assert setting(api) == {"confirm": True}
    move(api, home - 2)
    [question] = waiting(api, record)
    assert (confirm("false"), confirm(None), confirm(False)) == (400, 400, 204)
    assert (setting(api), setting(server.admin)) == ({"confirm": False}, {"confirm": True})
    assert server.connect()("put", "/account/close-doses", {"confirm": False}).status_code == 401
    assert waiting(api, record) == [question]
    move(api, home)
    move(api, home - 2)
    assert waiting(api, record) == []
    settle(server, clock.now() + timedelta(hours=5))
    assert stock_of(api, record)["amount"] == "11"


def test_fixing_the_time_zone_is_protected(server: Server) -> None:
    """地域の名前だけを受け付ける。他人の薬は、ないものとして扱う。"""
    api, stranger = server.member("travel-owner"), server.member("travel-stranger")
    record = add(api)
    for wrong in ("Mars/Base", "", 9, "x" * 65):
        assert fix(api, record, wrong) == 400
    assert fix(stranger, record, "Asia/Tokyo") == 404
    assert fix(server.admin, record, "Asia/Tokyo") == 404
    assert fix(server.connect(), record, "Asia/Tokyo") == 401
    assert item_of(api, record)["fixedTimeZone"] is None
