"""予定のある薬の「飲んだ」のテスト（R-13、R-13a、ADR-0013）。

どの時刻に実行しても同じ結果になるように、利用者のタイムゾーンを、今が昼の 12 時台になる地域にする。
朝の回（8:00）は過ぎ、夕の回（19:00）はこれからになる。
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Any

import pytest

import clock
from conftest import Server
from contract import Api
from data import as_needed, dose, scheduled
from test_manual_stock import amounts, ledger, set_manual
from test_stock import add, edit, next_dose, rewind, settle
from test_today import today

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

DAY_MS = 86_400_000


def move_to_noon(api: Api) -> None:
    """今が昼の 12 時台の地域へ移す。いつ実行しても、今日の朝の回は過ぎ、夕の回は残っている。"""
    ahead = 12 - clock.now().hour
    # `Etc/GMT` の名前では、符号が逆になる。
    zone = {"name": f"Etc/GMT{-ahead:+d}" if ahead else "Etc/GMT", "auto": False}
    assert api("put", "/account/time-zone", zone).status_code == 204


def noon_member(server: Server, name: str) -> Api:
    """今が昼の 12 時台の地域にいて、手動の管理が ON の利用者を作る。"""
    api = server.member(name)
    move_to_noon(api)
    set_manual(api)
    return api


def add_since_yesterday(server: Server, api: Api, back: int = 1, **changes: Any) -> dict[str, Any]:
    """昨日（`back` 日前）の今から数えていた薬を作る。昨日の夕と今日の朝が、自動の残量から減る。"""
    record = add(api, **changes)
    rewind(server, record, days=back)
    server.container.sql(
        "update stock_entries set created_at = created_at - ? where medication_id = ?",
        DAY_MS * back,
        record["medications"][0]["id"],
    )
    settle(server, clock.now())
    return record


def doses_of(api: Api, record: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """薬の今日の回を、回の鍵ごとに返す。"""
    item = record["medications"][0]["id"]
    doses = [one for one in today(api)["doses"] if one["medication"]["id"] == item]
    found = {one["key"]: one for one in doses}
    assert len(found) == len(doses)
    return found


def body_of(*doses: dict[str, Any]) -> dict[str, Any]:
    """「飲んだ」の入力を作る。"""
    return {"doses": [{"medicationId": one["medication"]["id"], "key": one["key"], "at": one["at"]} for one in doses]}


def press(api: Api, *doses: dict[str, Any]) -> int:
    """「飲んだ」を押し、ステータスを返す。"""
    return api("post", "/doses", body_of(*doses)).status_code


def cancel(api: Api, taken: dict[str, Any]) -> int:
    """「取り消す」を押し、ステータスを返す。"""
    return api("delete", "/doses/{id}", id=taken["taken"]["id"]).status_code


def tonight() -> datetime:
    """今日の夕の回の後の時点。"""
    return clock.now() + timedelta(hours=9)


def test_past_and_future_doses(server: Server) -> None:
    """過ぎた回も、これからの回も押せる。手動はすぐに、自動は予定の時刻に、1 度ずつ減る。"""
    api = noon_member(server, "taken-basic")
    record = add_since_yesterday(server, api)
    assert amounts(api, record) == ("12", "14")
    doses = doses_of(api, record)
    assert {key: (one["takable"], one["taken"]) for key, one in doses.items()} == {
        "slot:morning": (True, None),
        "slot:evening": (True, None),
    }
    assert press(api, *doses.values()) == 204
    assert amounts(api, record) == ("12", "12")
    after = doses_of(api, record)
    assert all(not one["takable"] and one["taken"]["cancellable"] for one in after.values())
    # 早く押しても、表示する時刻と順は変わらない。次に飲むのは明日の朝になる。
    assert [one["at"] for one in after.values()] == [one["at"] for one in doses.values()]
    assert next_dose(api, record) - datetime.fromisoformat(doses["slot:morning"]["at"]) == timedelta(days=1)
    # 2 度押しても、定期処理が何度来ても、それ以上は減らない。
    assert press(api, *doses.values()) == 204
    settle(server, tonight(), times=3)
    assert amounts(api, record) == ("11", "12")
    assert doses_of(api, record) == after


def test_cancel_and_press_again(server: Server) -> None:
    """取り消すと手動だけが戻り、また押せる。自動の残量は変わらない。"""
    api = noon_member(server, "taken-cancel")
    record = add_since_yesterday(server, api)
    for key in ("slot:morning", "slot:evening"):
        for _ in range(2):
            assert press(api, doses_of(api, record)[key]) == 204
            taken = doses_of(api, record)[key]
            assert cancel(api, taken) == 204
            assert cancel(api, taken) == 409
            assert amounts(api, record) == ("12", "14")
            assert doses_of(api, record)[key]["takable"]
    # 早く押して取り消した回も、予定の時刻には自動で減る。
    settle(server, tonight())
    assert amounts(api, record) == ("11", "14")
    assert ledger(server, record) == [(1_400_000, "start"), *[(-100_000, "dose"), (100_000, "cancel")] * 4]


def test_doses_before_manual_stock(server: Server) -> None:
    """手動の残量を数え始める前の回は、始めの残量に入っているので押せない。"""
    api = noon_member(server, "taken-before")
    record = add_since_yesterday(server, api)
    set_manual(api, False)
    hidden = doses_of(api, record)
    assert not any(one["takable"] or one["taken"] for one in hidden.values())
    assert press(api, hidden["slot:evening"]) == 409
    set_manual(api)
    doses = doses_of(api, record)
    assert [one["takable"] for one in doses.values()] == [False, True]
    assert press(api, doses["slot:morning"]) == 409
    # 1 つでも押せない回があれば、どれも記録しない。
    assert press(api, doses["slot:evening"], doses["slot:morning"]) == 409
    assert amounts(api, record) == ("12", "12")
    assert doses_of(api, record) == doses


@pytest.mark.parametrize("cancelled", [False, True])
def test_time_changes_after_early_dose(server: Server, cancelled: bool) -> None:
    """早く押した後で夕食の時刻を変えても、自動の残量は 1 度だけ減る。取り消した後なら、新しい時刻に減る。"""
    api = noon_member(server, f"taken-moved-{cancelled}".lower())
    record = add_since_yesterday(server, api)
    settings = api("get", "/timings").json()["settings"]
    for time in ("20:00", "17:00"):
        press(api, doses_of(api, record)["slot:evening"])
        if cancelled:
            cancel(api, doses_of(api, record)["slot:evening"])
        api("put", "/account/timings", {**settings, "times": {**settings["times"], "evening": time}})
        assert len(doses_of(api, record)) == 2
    settle(server, tonight())
    assert amounts(api, record) == ("11", "14" if cancelled else "13")
    evening = doses_of(api, record)["slot:evening"]
    assert (evening["taken"] is None) == cancelled


def test_dosage_changes_after_early_dose(server: Server) -> None:
    """早く押した後で用法からその回を消しても、押したときの量が自動の残量から減る。"""
    api = noon_member(server, "taken-edited")
    record = add_since_yesterday(server, api, totalOverride="14")
    press(api, doses_of(api, record)["slot:evening"])
    edit(api, record, totalOverride="14", dosage=scheduled(dose("morning", "3")))
    assert amounts(api, record) == ("12", "13")
    settle(server, tonight())
    assert amounts(api, record) == ("11", "13")


def test_count_after_early_dose(server: Server) -> None:
    """早く飲んだ後で実数を入れたら、その回をもう一度は減らさない。その回を選んだときだけ数え直す。"""
    api = noon_member(server, "taken-count")
    record = add_since_yesterday(server, api)
    item = record["medications"][0]["id"]
    evening = doses_of(api, record)["slot:evening"]
    press(api, evening)
    api("put", "/medications/{id}/stock", {"amount": "9", "firstDoseAt": None}, id=item)
    assert amounts(api, record) == ("9", "9")
    after = doses_of(api, record)["slot:evening"]
    assert after["taken"] and not after["taken"]["cancellable"]
    assert cancel(api, after) == 409
    assert next_dose(api, record) > datetime.fromisoformat(evening["at"])
    settle(server, tonight())
    assert amounts(api, record) == ("9", "9")

    api("put", "/medications/{id}/stock", {"amount": "9", "firstDoseAt": evening["at"]}, id=item)
    assert doses_of(api, record)["slot:evening"]["takable"]
    settle(server, tonight())
    assert amounts(api, record) == ("8", "9")


def test_switching_after_early_dose(server: Server) -> None:
    """早く押した後で OFF と ON を切り替えても、予定の時刻が来れば 2 つの残量はそろう。"""
    api = noon_member(server, "taken-switch")
    record = add_since_yesterday(server, api)
    press(api, doses_of(api, record)["slot:evening"])
    set_manual(api, False)
    set_manual(api)
    assert amounts(api, record) == ("12", "11")
    assert not doses_of(api, record)["slot:evening"]["taken"]["cancellable"]
    settle(server, tonight())
    assert amounts(api, record) == ("11", "11")


def test_short_manual_stock(server: Server) -> None:
    """手動の残量が足りなくても負にならず、取り消すと、減らした分だけが戻る。"""
    api = noon_member(server, "taken-short")
    record = add_since_yesterday(server, api, totalOverride="2.5")
    assert amounts(api, record) == ("0.5", "2.5")
    set_manual(api, False)
    set_manual(api)
    press(api, doses_of(api, record)["slot:evening"])
    assert amounts(api, record) == ("0.5", "0")
    assert cancel(api, doses_of(api, record)["slot:evening"]) == 204
    assert amounts(api, record) == ("0.5", "0.5")


def test_concurrent_presses(server: Server) -> None:
    """同時に押しても、同時に取り消しても、1 度しか変わらない。"""
    api = noon_member(server, "taken-race")
    record = add_since_yesterday(server, api)
    evening = doses_of(api, record)["slot:evening"]
    with ThreadPoolExecutor(8) as pool:
        assert {task.result() for task in [pool.submit(press, api, evening) for _ in range(8)]} == {204}
        assert amounts(api, record) == ("12", "13")
        taken = doses_of(api, record)["slot:evening"]
        results = sorted(task.result() for task in [pool.submit(cancel, api, taken) for _ in range(8)])
    assert results == [204] + [409] * 7
    assert amounts(api, record) == ("12", "14")


def test_only_todays_own_doses(server: Server) -> None:
    """今日の予定にない回、前の日の回、ほかの人の薬では、記録も取り消しもできない（R-41、R-45）。"""
    api = noon_member(server, "taken-guard")
    record = add_since_yesterday(server, api)
    tablet = add(api, dosageForm="as_needed", dosage=as_needed())["medications"][0]
    morning, evening = doses_of(api, record).values()
    yesterday = datetime.fromisoformat(evening["at"]) - timedelta(days=1)
    wrong = [
        {**evening, "at": yesterday.isoformat().replace("+00:00", "Z")},
        {**evening, "at": morning["at"]},
        {**evening, "key": "slot:noon"},
        {**evening, "key": "as_needed"},
        {**evening, "medication": tablet},
    ]
    assert [press(api, one) for one in wrong] == [409] * 5
    one = body_of(evening)["doses"][0]
    for doses in ([], [one] * 101, [{**one, "at": "今"}], [{**one, "key": "x" * 41}], [{**one, "medicationId": "1"}]):
        assert api("post", "/doses", {"doses": doses}).status_code == 400

    press(api, evening)
    taken = doses_of(api, record)["slot:evening"]
    stranger = noon_member(server, "taken-stranger")
    for other in (server.admin, stranger):
        assert (press(other, morning), cancel(other, taken)) == (404, 404)
    guest = server.connect()
    assert (press(guest, morning), cancel(guest, taken)) == (401, 401)
    foreign = {"origin": "https://example.com"}
    assert api.client.post("/api/v1/doses", json=body_of(morning), headers=foreign).status_code == 403
    api("delete", "/prescriptions/{id}", id=record["id"])
    assert (press(api, morning), cancel(api, taken)) == (404, 404)
    api("post", "/trash/{id}/restoration", id=record["id"])
    assert amounts(api, record) == ("12", "13")

    server.container.sql("update dose_events set day = '2020-01-01' where id = ?", taken["taken"]["id"])
    assert cancel(api, taken) == 409
