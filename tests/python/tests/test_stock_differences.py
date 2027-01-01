"""自動と手動の残量のずれのテスト（R-14 から R-14d、ADR-0013）。

利用者は、今が昼の 12 時台の地域にいる。昨日の夕の回（19:00）は 17 時間ほど前、今日の朝の回（8:00）は 4 時間ほど前になる。
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

import clock
from conftest import Server
from contract import Api
from data import dose, scheduled
from test_manual_stock import amounts, ledger, set_manual
from test_stock import add, settle, stock_of
from test_taken_doses import add_since_yesterday, cancel, doses_of, noon_member, press, tonight
from test_today import today

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES


def untaken(api: Api, record: dict[str, Any]) -> list[dict[str, Any]]:
    """押し忘れた回を返す。「今日」と記録の画面で、同じ内容になることも確かめる。"""
    stock = stock_of(api, record)
    item = record["medications"][0]["id"]
    shown = [one["stock"] for one in today(api)["differences"] if one["medication"]["id"] == item]
    assert shown == ([stock] if stock["untaken"] else [])
    return stock["untaken"]


def hours_ago(one: dict[str, Any]) -> float:
    """押し忘れた回が、何時間前のものか。"""
    return (clock.now() - datetime.fromisoformat(one["at"])).total_seconds() / 3600


def answer(api: Api, record: dict[str, Any], choice: str, *doses: dict[str, Any]) -> int:
    """押し忘れた回に答え、ステータスを返す。`choice` は `taken` か `skipped`。"""
    body = {"answer": choice, "doses": [one["id"] for one in doses]}
    return api("put", "/medications/{id}/doses", body, id=record["medications"][0]["id"]).status_code


def undo(api: Api, record: dict[str, Any]) -> int:
    """今日の朝の回の「飲まなかった」を取り消し、ステータスを返す。"""
    return api("delete", "/doses/{id}", id=doses_of(api, record)["slot:morning"]["skipped"]["id"]).status_code


def test_only_overdue_doses_are_reported(server: Server) -> None:
    """待つ時間を過ぎた回だけを、前の日のものも含めて早い順に返す。時間を変えると、すぐに変わる（R-14）。"""
    api = noon_member(server, "missed-basic")
    record = add_since_yesterday(server, api, dosage=scheduled(dose("morning", "1.5"), dose("evening", "0.5")))
    missed = untaken(api, record)
    assert [one["amount"] for one in missed] == ["0.5", "1.5"]
    assert [round(hours_ago(one)) // 4 for one in missed] in ([4, 1], [4, 0])
    for minutes, count in ((30, 2), (180, 2), (360, 1), (720, 1)):
        set_manual(api, True, minutes)
        assert len(untaken(api, record)) == count
    # 予定の時刻を過ぎただけでは、まだ知らせない。
    set_manual(api, True, 30)
    server.container.sql(
        "update dose_events set scheduled_at = ? where id = ?",
        int(clock.now().timestamp() * 1000) - 29 * 60_000,
        missed[1]["id"],
    )
    assert [one["id"] for one in untaken(api, record)] == [missed[0]["id"]]


def test_taken_doses_are_not_reported(server: Server) -> None:
    """押した回は外れ、取り消すと戻る。早く押した回と、まだの回は出ない。"""
    api = noon_member(server, "missed-taken")
    record = add_since_yesterday(server, api)
    yesterday, morning = untaken(api, record)
    press(api, *doses_of(api, record).values())
    assert untaken(api, record) == [yesterday]
    assert cancel(api, doses_of(api, record)["slot:morning"]) == 204
    assert untaken(api, record) == [yesterday, morning]
    settle(server, tonight())
    assert untaken(api, record) == [yesterday, morning]


def test_nothing_is_reported_without_manual_stock(server: Server) -> None:
    """手動の管理が OFF の間は出さない。ON にし直したときと、実数を入れたときは、前の回が消える（R-13b、R-15）。"""
    api = noon_member(server, "missed-off")
    record = add_since_yesterday(server, api)
    assert len(untaken(api, record)) == 2
    set_manual(api, False)
    assert untaken(api, record) == []
    set_manual(api)
    assert untaken(api, record) == []

    counted = add_since_yesterday(server, api)
    assert len(untaken(api, counted)) == 2
    item = counted["medications"][0]["id"]
    api("put", "/medications/{id}/stock", {"amount": "13", "firstDoseAt": None}, id=item)
    assert (untaken(api, counted), amounts(api, counted)) == ([], ("13", "13"))


def test_differences_are_private(server: Server) -> None:
    """ほかの人のずれは、管理者にも見せない（R-41）。ごみ箱の記録の分も出さない（R-45）。"""
    api = noon_member(server, "missed-private")
    record = add_since_yesterday(server, api)
    add(api)
    assert len(today(api)["differences"]) == 1
    set_manual(server.admin)
    assert today(server.admin)["differences"] == []
    api("delete", "/prescriptions/{id}", id=record["id"])
    assert today(api)["differences"] == []


def test_answers_align_both_stocks(server: Server) -> None:
    """飲んだなら手動を減らし、飲まなかったなら自動に戻す。どちらでも 2 つの残量はそろう（R-14b、R-14c）。"""
    api = noon_member(server, "answer-both")
    record = add_since_yesterday(server, api)
    yesterday, morning = untaken(api, record)
    assert amounts(api, record) == ("12", "14")
    assert answer(api, record, "taken", yesterday) == 204
    assert (untaken(api, record), amounts(api, record)) == ([morning], ("12", "13"))
    assert answer(api, record, "skipped", morning) == 204
    assert (untaken(api, record), amounts(api, record)) == ([], ("13", "13"))
    # 2 度押しても変わらない。違う答えには変えられない。
    assert answer(api, record, "taken", yesterday) == 204
    assert answer(api, record, "skipped", morning, morning) == 204
    assert (answer(api, record, "skipped", yesterday), answer(api, record, "taken", morning)) == (409, 409)
    # 戻した分は、もう一度は自動で減らない。次の回からはいつもどおり減る。
    settle(server, clock.now(), times=3)
    assert amounts(api, record) == ("13", "13")
    settle(server, tonight())
    assert amounts(api, record) == ("12", "13")


def test_old_doses_are_answered_together(server: Server) -> None:
    """何日も前の回も残り、まとめて答えられる。"""
    for choice, expected in (("taken", ("6", "6")), ("skipped", ("14", "14"))):
        api = noon_member(server, f"answer-old-{choice}")
        record = add_since_yesterday(server, api, back=4)
        missed = untaken(api, record)
        assert (len(missed), amounts(api, record)) == (8, ("6", "14"))
        assert answer(api, record, choice, *missed) == 204
        assert (untaken(api, record), amounts(api, record)) == ([], expected)


def test_skips_are_cancelled_on_the_same_day(server: Server) -> None:
    """今日の回への答えは、その日のうちなら何度でもやり直せる。前の日の回への答えは取り消せない（R-14d）。"""
    api = noon_member(server, "answer-undo")
    record = add_since_yesterday(server, api)
    yesterday, morning = untaken(api, record)
    for _ in range(2):
        answer(api, record, "skipped", morning)
        shown = doses_of(api, record)["slot:morning"]
        assert (shown["takable"], shown["taken"], shown["skipped"]["cancellable"]) == (False, None, True)
        assert press(api, shown) == 409
        assert undo(api, record) == 204
        assert (untaken(api, record), amounts(api, record)) == ([yesterday, morning], ("12", "14"))
    entries = [(-100_000, "dose"), (100_000, "skip"), (-100_000, "unskip"), (100_000, "skip"), (-100_000, "unskip")]
    assert ledger(server, record, "auto")[2:] == entries
    # 取り消した後は、「今日」からも押せる。
    assert press(api, doses_of(api, record)["slot:morning"]) == 204
    assert untaken(api, record) == [yesterday]
    for choice in ("skipped", "taken"):
        other = add_since_yesterday(server, api)
        [old, _] = untaken(api, other)
        answer(api, other, choice, old)
        assert api("delete", "/doses/{id}", id=old["id"]).status_code == 409


def test_skips_before_a_new_count_are_kept(server: Server) -> None:
    """実数を入れた後と、手動の管理を切り替えた後は、前の答えを取り消せない。戻すと、数が合わなくなる。"""
    api = noon_member(server, "answer-count")
    record = add_since_yesterday(server, api)
    [_, morning] = untaken(api, record)
    answer(api, record, "skipped", morning)
    set_manual(api, False)
    assert doses_of(api, record)["slot:morning"]["skipped"] is None
    assert api("delete", "/doses/{id}", id=morning["id"]).status_code == 409
    set_manual(api)
    assert not doses_of(api, record)["slot:morning"]["skipped"]["cancellable"]
    assert undo(api, record) == 409
    assert amounts(api, record) == ("13", "13")


def test_short_stock_is_returned_exactly(server: Server) -> None:
    """残りが 1 回分に足りなかった回では、減らした分だけを戻す。飲み終わった薬は、また続きから数える。"""
    api = noon_member(server, "answer-short")
    record = add_since_yesterday(server, api, totalOverride="1.5")
    [_, morning] = untaken(api, record)
    assert (morning["amount"], amounts(api, record)) == ("0.5", ("0", "1.5"))
    answer(api, record, "skipped", morning)
    assert amounts(api, record) == ("0.5", "1.5")
    # 戻した分がもう減っていたら、取り消しても負にならない。
    settle(server, tonight())
    assert undo(api, record) == 204
    assert amounts(api, record) == ("0", "1.5")
    assert answer(api, record, "taken", *untaken(api, record)) == 204
    assert amounts(api, record) == ("0", "0")


def test_concurrent_answers(server: Server) -> None:
    """同時に答えても、1 度しか変わらない。違う答えが重なったら、先のものだけが残る。"""
    api = noon_member(server, "answer-race")
    record = add_since_yesterday(server, api)
    yesterday, morning = untaken(api, record)
    with ThreadPoolExecutor(8) as pool:
        tasks = [pool.submit(answer, api, record, "skipped", yesterday) for _ in range(8)]
        assert {task.result() for task in tasks} == {204}
        assert amounts(api, record) == ("13", "14")
        choices = ("taken", "skipped") * 4
        results = [task.result() for task in [pool.submit(answer, api, record, one, morning) for one in choices]]
    assert sorted(results) == [204] * 4 + [409] * 4
    assert amounts(api, record) in (("13", "13"), ("14", "14"))


def test_only_own_missed_doses_are_answered(server: Server) -> None:
    """押し忘れでない回、別の薬の回、ほかの人の薬には答えられない（R-41、R-45）。1 つでも混ざれば、どれも記録しない。"""
    api = noon_member(server, "answer-guard")
    record, other = add_since_yesterday(server, api), add_since_yesterday(server, api)
    yesterday, morning = untaken(api, record)
    [foreign_dose, _] = untaken(api, other)
    press(api, doses_of(api, other)["slot:evening"])
    early = {"id": doses_of(api, other)["slot:evening"]["taken"]["id"]}
    for wrong in (foreign_dose, {"id": 999_999}, {"id": -1}):
        for choice in ("taken", "skipped"):
            assert answer(api, record, choice, yesterday, wrong) == 409
    # まだ予定の時刻が来ていない回を、自動の残量に戻させない。
    assert answer(api, other, "skipped", early) == 409
    assert amounts(api, record) == ("12", "14")

    path, item = "/medications/{id}/doses", record["medications"][0]["id"]
    for doses in ([], [morning["id"]] * 1001, ["1"], [1.5], None):
        assert api("put", path, {"answer": "taken", "doses": doses}, id=item).status_code == 400
    assert answer(api, record, "adjust", morning) == 400
    stranger = noon_member(server, "answer-stranger")
    assert [answer(one, record, "skipped", morning) for one in (server.admin, stranger)] == [404, 404]
    assert answer(server.connect(), record, "skipped", morning) == 401
    body = {"answer": "taken", "doses": [morning["id"]]}
    headers = {"origin": "https://example.com"}
    assert api.client.put(f"/api/v1/medications/{item}/doses", json=body, headers=headers).status_code == 403
    set_manual(api, False)
    assert answer(api, record, "taken", morning) == 409
    api("delete", "/prescriptions/{id}", id=record["id"])
    assert answer(api, record, "taken", morning) == 404
