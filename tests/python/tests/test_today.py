"""「今日」の画面のための API のテスト（R-19）。

コンテナの時刻は変えられないので、実行する時刻に左右されない組み合わせだけを確かめる。
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import clock
from conftest import Server
from contract import Api
from data import as_needed, dose, medication, prescription, scheduled
from test_stock import add, query, rewind, settle, stock_of

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

TOKYO = ZoneInfo("Asia/Tokyo")


def today(api: Api) -> dict[str, Any]:
    """今日の薬を読む。"""
    response = api("get", "/today")
    assert response.status_code == 200
    return response.json()


def dose_day(at: datetime) -> str:
    """初期の設定（25:00 まで）での、服用の上での日付。"""
    return f"{at.astimezone(TOKYO) - timedelta(hours=1, minutes=1):%Y-%m-%d}"


def test_doses_of_today(server: Server) -> None:
    """数えている間の今日の回を、記録したものも、まだのものも、早い順に返す。"""
    api = server.member("today-basic")
    timing = api("post", "/timings", {"name": "休憩", "icon": "mug", "time": "15:00"}).json()
    dosage = scheduled(dose("evening", "0.5"), dose(None, "2", timing["id"]), dose("morning", "1.5"))
    record = add(api, dosage=dosage, usage="水で飲む", totalOverride="100")
    # 昨日から数えていたことにすると、どの時刻に実行しても、今日の 3 回がそろう。
    rewind(server, record, days=1)
    before = today(api)
    assert before["day"] == dose_day(clock.now())
    shown = [(item["slot"], item["timing"], item["amount"]) for item in before["doses"]]
    assert shown == [
        ("morning", None, "1.5"),
        (None, {"name": "休憩", "icon": "mug"}, "2"),
        ("evening", None, "0.5"),
    ]
    first = before["doses"][0]
    at = datetime.fromisoformat(first["at"]).astimezone(TOKYO)
    assert (f"{at:%Y-%m-%d %H:%M}", first["relation"]) == (f"{before['day']} 08:00", "after_meal")
    assert first["medication"]["usage"] == "水で飲む"
    # 読んだだけでは減らない。反映した後も、同じ一覧に見える。
    settle(server, clock.now())
    assert today(api) == before
    settle(server, clock.now() + timedelta(days=2))
    assert today(api) == before


def test_doses_stop_when_stock_runs_out(server: Server) -> None:
    """残りで飲める回だけを返す。飲み終わった薬は、記録した回だけが残る。"""
    api = server.member("today-end")
    record = add(api, totalOverride="1")
    rewind(server, record, days=2)
    assert today(api)["doses"] == []
    settle(server, clock.now())
    assert today(api)["doses"] == []


def test_doses_without_amount(server: Server) -> None:
    """量を決めていない回は、残量を減らさないが、飲む予定としては見せる。"""
    api = server.member("today-unknown")
    add(api, dosage=scheduled(dose("morning", None), dose("evening")), totalOverride="10")
    assert [item["amount"] for item in today(api)["doses"]] == [None, "1"]


def test_unscheduled_medications(server: Server) -> None:
    """頓服と、用法が文だけの薬は、時刻のない薬として返す。数えていない薬は返さない。"""
    api = server.member("today-unscheduled")
    items = [
        medication(name="頓服", dosageForm="as_needed", dosage=as_needed()),
        medication(name="文だけ"),
        medication(name="昔の薬", tracking=None),
        medication(name="未購入", acquired=False),
    ]
    api("post", "/prescriptions", prescription(medications=items))
    result = today(api)
    assert result["doses"] == []
    assert [(item["medication"]["name"], item["stock"]["amount"]) for item in result["unscheduled"]] == [
        ("頓服", "7"),
        ("文だけ", "10.5"),
    ]
    assert result["unscheduled"][0]["dosage"] == as_needed()


def test_today_is_private(server: Server) -> None:
    """ほかの人の薬は、管理者にも見えない（R-41）。ごみ箱の記録は、本人にも見えない（R-45）。"""
    api = server.member("today-owner")
    record = add(api, name="他人に見えない薬")
    rewind(server, record, days=1)
    assert len(today(api)["doses"]) == 2
    for other in (server.admin, server.member("today-stranger")):
        assert "他人に見えない薬" not in str(today(other))
    assert server.connect()("get", "/today").status_code == 401
    api("delete", "/prescriptions/{id}", id=record["id"])
    assert today(api)["doses"] == []


def add_as_needed(api: Api, **changes: Any) -> dict[str, Any]:
    """痛いときに 1 錠飲む頓服を、7 回分登録する。"""
    return add(api, **{"dosageForm": "as_needed", "dosage": as_needed(), **changes})


def item_id(record: dict[str, Any]) -> int:
    """記録の最初の薬の ID。"""
    return record["medications"][0]["id"]


def take(api: Api, record: dict[str, Any], amount: str = "1") -> int:
    """頓服を飲んだことを記録し、ステータスを返す。"""
    return api("post", "/medications/{id}/doses", {"amount": amount}, id=item_id(record)).status_code


def intake_of(api: Api) -> dict[str, Any]:
    """ただ 1 つの頓服の、今日の記録を読む。"""
    [item] = today(api)["unscheduled"]
    return item["intake"]


def test_as_needed_dose_is_recorded_and_cancelled(server: Server) -> None:
    """「飲んだ」で 1 回分減り、取り消すと戻る。台帳の行は消さずに足す（R-18a）。"""
    api = server.member("today-take")
    record = add_as_needed(api)
    assert intake_of(api) == {"amount": "1", "lastTakenAt": None, "taken": []}
    started = clock.now()
    assert [take(api, record), take(api, record, "1.5")] == [204, 204]
    assert stock_of(api, record)["amount"] == "4.5"
    first, second = intake_of(api)["taken"]
    assert (first["amount"], second["amount"], second["cancellable"]) == ("1", "1.5", True)
    assert intake_of(api)["lastTakenAt"] == second["at"]
    assert abs(datetime.fromisoformat(first["at"]) - started) < timedelta(seconds=30)
    # 定期処理と重なっても、もう一度は減らない。
    settle(server, clock.now() + timedelta(days=2))
    assert stock_of(api, record)["amount"] == "4.5"

    assert api("delete", "/doses/{id}", id=second["id"]).status_code == 204
    assert api("delete", "/doses/{id}", id=second["id"]).status_code == 404
    assert stock_of(api, record)["amount"] == "6"
    assert intake_of(api) == {"amount": "1", "lastTakenAt": first["at"], "taken": [first]}
    entries = query(
        server.container, f"select amount, reason from stock_entries where medication_id = {item_id(record)}"
    )
    assert [(entry["amount"], entry["reason"]) for entry in entries] == [
        (700_000, "start"),
        (-100_000, "dose"),
        (-150_000, "dose"),
        (150_000, "cancel"),
    ]


def test_last_as_needed_dose(server: Server) -> None:
    """残りより多く飲んでも負にならず、取り消すと、実際に減らした分だけが戻る。残りがなければ記録できない。"""
    api = server.member("today-last")
    record = add_as_needed(api, totalOverride="0.5")
    assert take(api, record) == 204
    assert stock_of(api, record)["amount"] == "0"
    assert take(api, record) == 400
    # 飲み終わっても、その日のうちは取り消せる。
    [taken] = intake_of(api)["taken"]
    api("delete", "/doses/{id}", id=taken["id"])
    assert stock_of(api, record)["amount"] == "0.5"


def test_concurrent_cancellation(server: Server) -> None:
    """同時に取り消しても、1 度しか戻らない。"""
    api = server.member("today-race")
    record = add_as_needed(api)
    take(api, record)
    [taken] = intake_of(api)["taken"]
    with ThreadPoolExecutor(8) as pool:
        requests = [pool.submit(api, "delete", "/doses/{id}", id=taken["id"]) for _ in range(8)]
    assert sorted(request.result().status_code for request in requests) == [204] + [404] * 7
    assert stock_of(api, record)["amount"] == "7"


def test_old_doses_cannot_be_cancelled(server: Server) -> None:
    """前の日の分と、残量を数え直す前の分は取り消せない。最後に飲んだ時点には残る。"""
    api = server.member("today-old")
    record = add_as_needed(api)
    take(api, record)
    [taken] = intake_of(api)["taken"]
    api("put", "/medications/{id}/stock", {"amount": "3", "firstDoseAt": None}, id=item_id(record))
    assert intake_of(api)["taken"] == [{**taken, "cancellable": False}]
    assert api("delete", "/doses/{id}", id=taken["id"]).json() == {"error": {"code": "dose_not_cancellable"}}

    take(api, record)
    latest = intake_of(api)["taken"][-1]
    server.container.sql("update dose_events set day = '2020-01-01' where id = ?", latest["id"])
    assert api("delete", "/doses/{id}", id=latest["id"]).status_code == 409
    assert stock_of(api, record)["amount"] == "2"
    assert intake_of(api)["lastTakenAt"] == latest["at"]


def test_only_as_needed_doses_are_recorded_by_hand(server: Server) -> None:
    """予定のある薬、用法が文だけの内服薬、数えていない薬では記録できない。文だけの屯服では記録できる。"""
    api = server.member("today-kinds")
    refused = [add(api), add(api, dosage=None), add_as_needed(api, tracking=None), add_as_needed(api, acquired=False)]
    assert [take(api, record) for record in refused] == [400] * 4
    written = add(api, dosageForm="as_needed", dosage=None, doseAmount="2", usage="痛いとき")
    shown = next(item for item in today(api)["unscheduled"] if item["intake"])
    assert shown["intake"]["amount"] == "2"
    assert take(api, written, "2") == 204
    for amount in ("0", "0.00", "-1", "", 1):
        body = {"amount": amount}
        assert api("post", "/medications/{id}/doses", body, id=item_id(written)).status_code == 400

    # 自動で記録した回は、頓服の取り消しでは消せない。
    scheduled_record = refused[0]
    rewind(server, scheduled_record, days=1)
    settle(server, clock.now())
    joined = "dose_events e join dose_schedules s on s.id = e.schedule_id"
    events = query(server.container, f"select e.id from {joined} where medication_id = {item_id(scheduled_record)}")
    assert api("delete", "/doses/{id}", id=events[-1]["id"]).status_code == 409


def test_only_owner_can_record_doses(server: Server) -> None:
    """ほかの人の薬は、管理者でも記録も取り消しもできない（R-41）。ごみ箱の記録では、本人にもできない（R-45）。"""
    owner = server.member("today-guarded")
    record = add_as_needed(owner)
    take(owner, record)
    [taken] = intake_of(owner)["taken"]
    for other in (server.admin, server.member("today-intruder")):
        assert take(other, record) == 404
        assert other("delete", "/doses/{id}", id=taken["id"]).status_code == 404
    assert take(server.connect(), record) == 401
    assert server.connect()("delete", "/doses/{id}", id=taken["id"]).status_code == 401
    foreign = {"origin": "https://example.com"}
    assert owner.client.delete(f"/api/v1/doses/{taken['id']}", headers=foreign).status_code == 403
    owner("delete", "/prescriptions/{id}", id=record["id"])
    assert take(owner, record) == 404
    assert owner("delete", "/doses/{id}", id=taken["id"]).status_code == 404
    owner("post", "/trash/{id}/restoration", id=record["id"])
    assert stock_of(owner, record)["amount"] == "6"
