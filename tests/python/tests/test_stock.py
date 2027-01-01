"""服薬の予定と残量のテスト（R-05、R-10、R-12、R-15a、R-36）。

定期処理は、コンテナの中で今と違う時刻を渡して動かす。待たずに、何日も先の状態を作れる。
"""

import subprocess
import time
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import pytest

import clock
from conftest import Container, Server, ago, connect, docker, log_in, set_up
from contract import Api
from data import as_needed, dose, medication, prescription, scheduled

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

SETTLE = """
import { openDatabase } from "/app/src/server/db/client.ts";
import { settleEveryone } from "/app/src/server/services/stock.ts";
const [at, times] = process.argv.slice(1);
const database = openDatabase("/data/medoteh.sqlite");
for (let i = 0; i < Number(times); i += 1) {
  if (settleEveryone(database, new Date(at)) > 0) process.exit(1);
}
"""


def settle(server: Server, at: datetime, times: int = 1) -> None:
    """`at` の時点の定期処理を動かす。"""
    code = """
    const { getDatabase } = await load("server/db/client.ts");
    const { settleEveryone } = await load("server/services/stock.ts");
    for (let i = 0; i < args[1]; i += 1) {
      if (settleEveryone(getDatabase(), new Date(args[0])) > 0) throw new Error("反映できない薬がある");
    }
    """
    server.container.call(code, at.isoformat(), times)


def query(container: Container, statement: str) -> list[dict[str, Any]]:
    """DB を読む。API に出ない履歴を調べるときにだけ使う。"""
    return container.call("return open({ readonly: true }).prepare(args[0]).all()", statement)


def add(api: Api, **changes: Any) -> dict[str, Any]:
    """薬が 1 つの記録を登録して返す。省略すると、朝食後と夕食後に 1 錠ずつ、7 日分とする。"""
    item = medication(**{"dosage": scheduled(), **changes})
    response = api("post", "/prescriptions", prescription(medications=[item]))
    assert response.status_code == 201
    return response.json()


def item_of(api: Api, record: dict[str, Any]) -> dict[str, Any]:
    """記録の最初の薬を読み直す。"""
    return api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"][0]


def stock_of(api: Api, record: dict[str, Any]) -> dict[str, Any]:
    """記録の最初の薬の残量を読み直す。"""
    return item_of(api, record)["stock"]


def next_dose(api: Api, record: dict[str, Any]) -> datetime:
    """次に飲む時点。"""
    return datetime.fromisoformat(stock_of(api, record)["nextDoseAt"])


def edit(api: Api, record: dict[str, Any], **changes: Any) -> dict[str, Any]:
    """記録の薬を直し、直した後の薬を返す。"""
    item = medication(**{"id": record["medications"][0]["id"], "dosage": scheduled(), **changes})
    response = api("put", "/prescriptions/{id}", prescription(medications=[item]), id=record["id"])
    assert response.status_code == 200
    return response.json()["medications"][0]


def test_doses_reduce_stock(server: Server) -> None:
    """予定の時刻になると 1 回分ずつ減る。その前には減らない。"""
    api = server.member("stock-basic")
    record = add(api, dosage=scheduled(dose("morning", "1.5"), dose("evening", "0.5")))
    stock = stock_of(api, record)
    assert (stock["amount"], stock["automatic"], stock["daysLeft"]) == ("14", True, 7)
    first = next_dose(api, record)
    tokyo = first + timedelta(hours=9)
    assert (tokyo.hour, tokyo.minute) in ((8, 0), (19, 0))

    settle(server, first - timedelta(seconds=1))
    assert stock_of(api, record)["amount"] == "14"
    settle(server, first)
    assert stock_of(api, record)["amount"] == ("12.5" if tokyo.hour == 8 else "13.5")
    # 1 日たてば、どちらから始めても朝と夕の両方を飲んでいる。
    settle(server, first + timedelta(hours=23))
    assert stock_of(api, record)["amount"] == "12"
    assert stock_of(api, record)["daysLeft"] == 6


def test_stock_never_goes_below_zero(server: Server) -> None:
    """最後の回が 1 回分に足りなければ、残りだけを減らす。0 になったら、もう予定を作らない（R-12）。"""
    api = server.member("stock-end")
    record = add(api, dosage=scheduled(dose("morning", "2")), totalOverride="5")
    settle(server, clock.now() + timedelta(days=30))
    stock = stock_of(api, record)
    assert (stock["amount"], stock["daysLeft"], stock["nextDoseAt"]) == ("0", 0, None)
    item = record["medications"][0]["id"]
    entries = query(server.container, f"select amount, reason from stock_entries where medication_id = {item}")
    assert [entry["amount"] for entry in entries] == [500_000, -200_000, -200_000, -100_000]


def test_repeated_and_overlapping_runs(server: Server) -> None:
    """同じ定期処理を続けて呼んでも、同時に呼んでも、途中からやり直しても、同じ回は 1 度しか減らない。"""
    api = server.member("stock-race")
    record = add(api)
    later = next_dose(api, record) + timedelta(days=2, hours=1)
    command = ["docker", "exec", server.container.id, "node", "--input-type=module", "-e", SETTLE]
    running = [subprocess.Popen([*command, later.isoformat(), "5"]) for _ in range(4)]
    assert [process.wait(60) for process in running] == [0] * 4
    assert stock_of(api, record)["amount"] == "9"

    # どこまで反映したかの記録だけが戻っても、服薬の記録が二重の減算を防ぐ。
    rewind = "update dose_schedules set settled_until = created_at where medication_id = ?"
    server.container.sql(rewind, record["medications"][0]["id"])
    settle(server, later)
    assert stock_of(api, record)["amount"] == "9"


def rewind(server: Server, record: dict[str, Any], days: int) -> None:
    """反映の済んだ時点を過去に戻し、その間アプリが止まっていた状態を作る。"""
    statement = (
        "update dose_schedules set settled_until = settled_until - ? where medication_id = ? and ended_at is null"
    )
    server.container.sql(statement, days * 86_400_000, record["medications"][0]["id"])


def test_missed_doses_are_applied_after_restart(start_container: Callable[..., Container]) -> None:
    """止まっていた間の服薬は、起動した後にまとめて反映される（R-36）。強制終了でも失われない。"""
    server = set_up(start_container("-e", "MEDOTEH_TLS=off", "-e", "MEDOTEH_TICK_INTERVAL_SECONDS=3600"))
    record = add(server.admin, dosage=scheduled(dose("morning")))
    # 毎日 1 回なので、どの時刻に実行しても、4 日で 4 回分になる。
    rewind(server, record, days=4)
    docker("kill", server.container.id)
    docker("start", server.container.id)
    server.container.wait_until_healthy()
    api = connect(f"http://{server.container.address(3000)}")
    log_in(api, "admin", "correct horse battery")
    wait_for_amount(api, record, "3")


def test_scheduler_keeps_running(start_container: Callable[..., Container]) -> None:
    """起動した後も、決めた間隔で動き続ける（R-31）。"""
    server = set_up(start_container("-e", "MEDOTEH_TLS=off", "-e", "MEDOTEH_TICK_INTERVAL_SECONDS=1"))
    first, second = (add(server.admin, dosage=scheduled(dose("morning"))) for _ in range(2))
    for record in (first, second):
        rewind(server, record, days=2)
        wait_for_amount(server.admin, record, "5")


def wait_for_amount(api: Api, record: dict[str, Any], amount: str) -> None:
    """残量が `amount` になるまで待つ。"""
    deadline = time.monotonic() + 15
    while stock_of(api, record)["amount"] != amount:
        assert time.monotonic() < deadline
        time.sleep(0.2)


def test_tick_is_closed_to_outsiders(server: Server) -> None:
    """定期処理は、ログインしていても外からは呼べない。あることも伝えない（S-22）。"""
    for headers in ({}, {"x-medoteh-tick": ""}, {"x-medoteh-tick": "0" * 64}):
        for client in (server.admin.client, server.connect().client):
            response = client.post("/api/internal/tick", headers=headers)
            assert response.status_code == 404 and response.content == b""


def test_changes_do_not_rewrite_the_past(server: Server) -> None:
    """用法、時刻、タイムゾーンを変えても、変える前の回は、変える前の設定で数える。"""
    # どの時刻に実行しても、過ぎた 1 日には朝と夕の 2 回分が入る。
    api = server.member("stock-past")
    corrected, retimed = add(api, totalOverride="14"), add(api)
    for record in (corrected, retimed):
        rewind(server, record, days=1)
    edit(api, corrected, dosage=scheduled(dose("morning", "3")), totalOverride="14")
    assert stock_of(api, corrected)["amount"] == "12"
    settings = api("get", "/timings").json()["settings"]
    api("put", "/account/timings", {**settings, "times": {**settings["times"], "evening": "20:00"}})
    assert stock_of(api, retimed)["amount"] == "12"

    traveler = server.member("stock-traveler")
    record = add(traveler)
    rewind(server, record, days=1)
    traveler("put", "/account/time-zone", {"name": "America/New_York", "auto": False})
    assert stock_of(traveler, record)["amount"] == "12"
    # 飲んだ直後に移ると、近すぎる回（R-52d）が先の時刻で入る。過ぎた回だけを調べる。
    recorded = "select distinct time_zone from dose_events join dose_schedules s on s.id = schedule_id"
    past = f"medication_id = {record['medications'][0]['id']} and scheduled_at <= {ago()}"
    assert query(server.container, f"{recorded} where {past}") == [{"time_zone": "Asia/Tokyo"}]
    # 移った先でも、現地の同じ時刻に飲む（ADR-0015）。
    local = next_dose(traveler, record).astimezone(ZoneInfo("America/New_York"))
    assert (local.hour, local.minute) in ((8, 0), (19, 0))


def test_moved_time_is_not_counted_twice(server: Server) -> None:
    """飲んだ後で、その日の同じ回の時刻を遅くしても、もう一度は減らない。"""
    api = server.member("stock-moved")
    record = add(api, dosage=scheduled(dose("morning")))
    first = next_dose(api, record)
    settle(server, first)
    settings = api("get", "/timings").json()["settings"]
    api("put", "/account/timings", {**settings, "times": {**settings["times"], "morning": "10:00"}})
    assert next_dose(api, record) == first + timedelta(days=1, hours=2, minutes=30)
    settle(server, first + timedelta(hours=5))
    assert stock_of(api, record)["amount"] == "6"
    settle(server, first + timedelta(days=1, hours=5))
    assert stock_of(api, record)["amount"] == "5"


@pytest.mark.parametrize(
    ("name", "rule", "expected"),
    [
        ("weekly", {"dayRule": "weekdays", "weekdays": ["mon", "thu"]}, "6"),
        ("other", {"dayRule": "every_other_day"}, "3"),
    ],
)
def test_doses_follow_days(server: Server, name: str, rule: dict[str, Any], expected: str) -> None:
    """飲む日だけを数える。14 日の間に、週 2 回なら 4 回、1 日おきなら 7 回になる。"""
    api = server.member(f"stock-{name}")
    record = add(api, dosage=scheduled(dose("morning"), **rule), totalOverride="10")
    settle(server, next_dose(api, record) + timedelta(days=14, hours=-1))
    assert stock_of(api, record)["amount"] == expected


def test_late_night_belongs_to_the_day_before(server: Server) -> None:
    """25:00 の服用は、前の日の曜日で数える（R-11）。月曜日の分は、時計では火曜日の 1:00 になる。"""
    api = server.member("stock-night")
    timing = api("post", "/timings", {"name": "夜勤明け", "icon": "mug", "time": "01:00"}).json()
    rule = {"dayRule": "weekdays", "weekdays": ["mon"]}
    record = add(api, dosage=scheduled(dose(None, timing=timing["id"]), **rule))
    local = next_dose(api, record).astimezone(ZoneInfo("Asia/Tokyo"))
    assert (local.weekday(), local.hour, local.minute) == (1, 1, 0)


def test_first_dose_can_be_chosen(server: Server) -> None:
    """もう飲んだ回から始めると、その分をすぐに減らす。先の回から始めると、それまで減らない。"""
    api = server.member("stock-first")
    daily = scheduled(dose("morning"))
    upcoming = next_dose(api, add(api, dosage=daily))

    def start(at: datetime) -> dict[str, Any]:
        return add(api, dosage=daily, tracking={"firstDoseAt": f"{at:%Y-%m-%dT%H:%M:%SZ}"})

    assert stock_of(api, start(upcoming - timedelta(days=1)))["amount"] == "6"
    later = start(upcoming + timedelta(days=3))
    assert next_dose(api, later) == upcoming + timedelta(days=3)
    settle(server, upcoming + timedelta(days=2))
    assert stock_of(api, later)["amount"] == "7"

    # 昔の時点を受け取ると、登録しただけで残量がなくなる。
    for at in (clock.now() - timedelta(days=3), clock.now() + timedelta(days=400)):
        item = medication(dosage=daily, tracking={"firstDoseAt": f"{at:%Y-%m-%dT%H:%M:%SZ}"})
        assert api("post", "/prescriptions", prescription(medications=[item])).status_code == 400


def test_stock_without_schedule(server: Server) -> None:
    """頓服と、量や時刻の分からない薬は、残量だけを持ち、自動では減らない（R-18）。"""
    api = server.member("stock-manual")
    records = [
        add(api, dosageForm="as_needed", dosage=as_needed()),
        add(api, dosage=None),
        add(api, dosage=scheduled(dose("morning", None)), totalOverride="10.5"),
    ]
    settle(server, clock.now() + timedelta(days=5))
    for record, amount in zip(records, ("7", "10.5", "10.5"), strict=True):
        expected = {"amount": amount, "manualAmount": None, "automatic": False, "daysLeft": None}
        assert stock_of(api, record) == {**expected, "nextDoseAt": None, "untaken": [], "waiting": []}
    # 総量が分からなければ、数え始められない。
    assert stock_of(api, add(api, dosage=None, doseAmount=None)) is None


def test_acquisition_starts_and_ends_stock(server: Server) -> None:
    """未購入に戻すと残量は 0 になるが、服薬の履歴は残る。もう一度買うと、総量から始まる（R-05、R-15a）。"""
    api = server.member("stock-acquired")
    record = add(api, acquired=False)
    item = record["medications"][0]["id"]
    assert stock_of(api, record) is None
    # 買っていない薬は、残量を入れても数えない。
    assert api("put", "/medications/{id}/stock", {"amount": "5", "firstDoseAt": None}, id=item).status_code == 400
    api("put", "/medications/{id}/acquisition", {"acquired": True}, id=item)
    settle(server, next_dose(api, record))
    assert stock_of(api, record)["amount"] == "13"

    api("put", "/medications/{id}/acquisition", {"acquired": False}, id=item)
    assert stock_of(api, record) is None
    totals = query(server.container, f"select sum(amount) as total from stock_entries where medication_id = {item}")
    assert totals == [{"total": 0}]
    joined = "dose_events join dose_schedules s on s.id = schedule_id"
    events = query(server.container, f"select count(*) as count from {joined} where medication_id = {item}")
    assert events == [{"count": 1}]
    api("put", "/medications/{id}/acquisition", {"acquired": True}, id=item)
    assert stock_of(api, record)["amount"] == "14"
    # 修正の画面から未購入に戻しても、同じになる。
    assert edit(api, record, acquired=False)["stock"] is None


def test_records_without_tracking(server: Server) -> None:
    """数えないことを選んだ薬は減らない。後から、今の残量を入れて始められる。"""
    api = server.member("stock-later")
    record = add(api, tracking=None)
    item = record["medications"][0]["id"]
    assert stock_of(api, record) is None
    # 記録を直しただけでは、数え始めない。
    assert edit(api, record, days=8)["stock"] is None
    assert api("put", "/medications/{id}/stock", {"amount": "5.5", "firstDoseAt": None}, id=item).status_code == 204
    first = next_dose(api, record)
    settle(server, first)
    assert stock_of(api, record)["amount"] == "4.5"
    # 数え直しても、台帳の前の行は残る。
    assert api("put", "/medications/{id}/stock", {"amount": "9", "firstDoseAt": None}, id=item).status_code == 204
    assert stock_of(api, record)["amount"] == "9"
    entries = query(server.container, f"select amount, reason from stock_entries where medication_id = {item}")
    assert [(entry["amount"], entry["reason"]) for entry in entries] == [
        (550_000, "start"),
        (-100_000, "dose"),
        (450_000, "adjust"),
    ]


def test_corrected_total_moves_stock(server: Server) -> None:
    """日数の入れ間違いを直すと、飲んだ分を残したまま、総量の差だけ残量が変わる。負にはならない。"""
    api = server.member("stock-corrected")
    record = add(api)
    settle(server, next_dose(api, record))
    assert edit(api, record, days=14)["stock"]["amount"] == "27"
    assert edit(api, record, days=7)["stock"]["amount"] == "13"
    assert edit(api, record, totalOverride="0.5")["stock"]["amount"] == "0"


def test_trash_and_deleted_account_pause_doses(server: Server) -> None:
    """ごみ箱の記録と、削除したアカウントでは減らない。戻しても、その間の分は減らさない（R-45）。"""
    api = server.member("stock-paused")
    record = add(api)
    later = clock.now() + timedelta(days=3)
    api("delete", "/prescriptions/{id}", id=record["id"])
    settle(server, later)
    rewind(server, record, days=3)
    api("post", "/trash/{id}/restoration", id=record["id"])
    settle(server, clock.now())
    assert stock_of(api, record)["amount"] == "14"

    user_id = server.id_of("stock-paused")
    server.admin("delete", "/users/{id}", id=user_id)
    settle(server, later)
    rewind(server, record, days=3)
    server.admin("patch", "/users/{id}", {"restore": True}, id=user_id)
    settle(server, clock.now())
    log_in(api, "stock-paused")
    assert stock_of(api, record)["amount"] == "14"


def test_purge_removes_stock_history(server: Server) -> None:
    """記録を完全に消すと、残量と服薬の履歴も残らない。ほかの記録のものには触れない。"""
    api = server.member("stock-purged")
    record, kept = add(api), add(api)
    settle(server, next_dose(api, record))
    api("delete", "/prescriptions/{id}", id=record["id"])
    assert api("delete", "/trash/{id}", id=record["id"]).status_code == 204
    item = record["medications"][0]["id"]
    for table in ("stock_entries", "dose_schedules"):
        assert query(server.container, f"select * from {table} where medication_id = {item}") == []
    orphans = "select * from dose_events where schedule_id not in (select id from dose_schedules)"
    assert query(server.container, orphans) == []
    assert stock_of(api, kept)["amount"] == "13"


def test_only_owner_can_change_stock(server: Server) -> None:
    """管理者でも、ほかの人の残量を変えられない（R-41）。形式の違う値も断る。"""
    owner = server.member("stock-owner")
    record = add(owner)
    item = record["medications"][0]["id"]
    body = {"amount": "1", "firstDoseAt": None}
    for other in (server.admin, server.member("stock-stranger")):
        assert other("put", "/medications/{id}/stock", body, id=item).status_code == 404
    assert server.connect()("put", "/medications/{id}/stock", body, id=item).status_code == 401
    foreign: httpx.Response = owner.client.put(
        f"/api/v1/medications/{item}/stock", json=body, headers={"origin": "https://example.com"}
    )
    assert foreign.status_code == 403
    for changes in ({"amount": "-1"}, {"amount": 1}, {"amount": "1.000001"}, {"firstDoseAt": "2026-04-01"}):
        assert owner("put", "/medications/{id}/stock", {**body, **changes}, id=item).status_code == 400
    assert stock_of(owner, record)["amount"] == "14"


def test_counting_again_keeps_the_schedule(server: Server) -> None:
    """次に飲む回を選ばずに残量だけを直しても、「1 日おき」の飲む日と、先の日から始まる予定は変わらない。"""
    api = server.member("stock-keep")
    now = clock.now()
    every_other_day = scheduled(dose("morning"), dayRule="every_other_day")
    # 今から 2 回目より後の朝を選ぶと、どの時刻に実行しても、次の朝は休みか、まだ始まっていない日になる。
    record = add(api, dosage=every_other_day)
    first = next_dose(api, record)
    item = record["medications"][0]["id"]
    for start in (first + timedelta(days=1), first + timedelta(days=5)):
        chosen = {"amount": "9", "firstDoseAt": start.isoformat().replace("+00:00", "Z")}
        assert api("put", "/medications/{id}/stock", chosen, id=item).status_code == 204
        assert next_dose(api, record) == start
        assert api("put", "/medications/{id}/stock", {"amount": "8", "firstDoseAt": None}, id=item).status_code == 204
        assert next_dose(api, record) == start
    # 数えている途中の、休みの日に直したとき。
    settle(server, now)
    server.container.sql(
        "update dose_schedules set settled_until = ? where medication_id = ? and ended_at is null",
        int(now.timestamp() * 1000),
        item,
    )
    resting = next_dose(api, record)
    api("put", "/medications/{id}/stock", {"amount": "7", "firstDoseAt": None}, id=item)
    assert next_dose(api, record) == resting
