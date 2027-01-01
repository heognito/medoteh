"""服用の中止と再開のテスト（R-17、R-17a、ADR-0014）。"""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from typing import Any

import clock
from conftest import Server
from contract import Api
from data import as_needed, medication, prescription, scheduled
from test_manual_stock import amounts
from test_stock import add, item_of, query, rewind, settle, stock_of
from test_stock_differences import answer, untaken
from test_taken_doses import add_since_yesterday, doses_of, move_to_noon, noon_member, press, tonight
from test_today import today

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

TAKING = {"status": "taking"}


def stopping(reason: str = "doctor", target: dict[str, Any] | None = None) -> dict[str, Any]:
    """服用をやめる入力。`target` は切り替え先の記録。"""
    return {"status": "stopped", "reason": reason, "switchedTo": target and target["id"]}


def change(api: Api, record: dict[str, Any], body: dict[str, Any]) -> int:
    """記録の最初の薬をやめるか再開し、ステータスを返す。"""
    return api("put", "/medications/{id}/status", body, id=record["medications"][0]["id"]).status_code


def shown_names(api: Api) -> set[str]:
    """「今日」に並ぶ薬の名前。"""
    body = today(api)
    return {one["medication"]["name"] for one in [*body["doses"], *body["unscheduled"]]}


def test_stopped_medication_is_not_reduced(server: Server) -> None:
    """やめると減らず、「今日」にも出ない。再開すると、やめていた間の分を引かずに続きから減る。"""
    api = server.member("stop-basic")
    move_to_noon(api)
    record = add(api, name="やめる薬")
    add(api, name="続ける薬")
    assert item_of(api, record)["stopped"] is None
    assert change(api, record, stopping()) == 204
    item = item_of(api, record)
    assert item["stopped"].pop("at") <= clock.now().isoformat()
    assert item["stopped"] == {"reason": "doctor", "switchedTo": None, "together": False}
    assert (item["stock"]["amount"], item["stock"]["nextDoseAt"]) == ("14", None)
    assert shown_names(api) == {"続ける薬"}
    settle(server, clock.now() + timedelta(days=3))
    assert stock_of(api, record)["amount"] == "14"

    # 4 日前にやめた状態にする。時刻の設定を変えても、間の分は減らない。
    rewind(server, record, days=4)
    settings = api("get", "/timings").json()["settings"]
    moved = {**settings, "times": {**settings["times"], "morning": "07:10"}}
    assert api("put", "/account/timings", moved).status_code == 204
    assert change(api, record, TAKING) == 204
    settle(server, clock.now())
    item = item_of(api, record)
    assert (item["stopped"], item["stock"]["amount"]) == (None, "14")
    assert item["stock"]["nextDoseAt"]
    settle(server, clock.now() + timedelta(days=1))
    assert stock_of(api, record)["amount"] == "12"


def test_doses_before_stopping_are_kept(server: Server) -> None:
    """やめる前の回は減らしてからやめる。定期処理が遅れていても、押し忘れがあっても、その分を失わない。"""
    api = noon_member(server, "stop-missed")
    record = add_since_yesterday(server, api, name="押し忘れた薬")
    # 昨日の夕と今日の朝を押し忘れ、今日の夕を早く押した。
    press(api, doses_of(api, record)["slot:evening"])
    assert amounts(api, record) == ("12", "13")
    missed = untaken(api, record)
    assert len(missed) == 2
    assert change(api, record, stopping()) == 204
    # 早く押した分は、もう予定の時刻に減らないので、やめたときに減る。
    assert amounts(api, record) == ("11", "13")
    # やめている間は、押し忘れを知らせず、答えも受け付けない。
    assert untaken(api, record) == [] and shown_names(api) == set()
    assert answer(api, record, "taken", *missed) == 409
    assert amounts(api, record) == ("11", "13")

    # 再開すると、同じ回をまた知らせる。
    assert change(api, record, TAKING) == 204
    assert untaken(api, record) == missed
    assert answer(api, record, "taken", missed[0]) == 204
    assert answer(api, record, "skipped", missed[1]) == 204
    assert amounts(api, record) == ("12", "12")
    # その日のうちに再開しても、早く押した回をもう一度減らさない。
    settle(server, tonight())
    assert amounts(api, record) == ("12", "12")


def test_as_needed_medication_can_be_stopped(server: Server) -> None:
    """頓服もやめられ、「今日」から消えて記録できなくなる。"""
    api = server.member("stop-as-needed")
    record = add(api, dosageForm="as_needed", dosage=as_needed())
    item = record["medications"][0]["id"]
    assert change(api, record, stopping("recovered")) == 204
    assert shown_names(api) == set()
    response = api("post", "/medications/{id}/doses", {"amount": "1"}, id=item)
    assert response.json()["error"]["code"] == "dose_not_takable"
    assert change(api, record, TAKING) == 204
    assert api("post", "/medications/{id}/doses", {"amount": "1"}, id=item).status_code == 204


def test_stock_of_stopped_medication_can_be_corrected(server: Server) -> None:
    """やめていても残量は直せる。次に飲む回は選べない。未購入に戻すと、中止も解ける。"""
    api = server.member("stop-correct")
    record = add(api)
    item = record["medications"][0]["id"]
    change(api, record, stopping())
    first = {"amount": "9", "firstDoseAt": (clock.now() - timedelta(days=1)).isoformat().replace("+00:00", "Z")}
    assert api("put", "/medications/{id}/stock", first, id=item).status_code == 400
    assert api("put", "/medications/{id}/stock", {**first, "firstDoseAt": None}, id=item).status_code == 204
    settle(server, clock.now() + timedelta(days=3))
    assert (stock_of(api, record)["amount"], item_of(api, record)["stopped"] is None) == ("9", False)

    for acquired in (False, True):
        api("put", "/medications/{id}/acquisition", {"acquired": acquired}, id=item)
        assert item_of(api, record)["stopped"] is None
    assert stock_of(api, record)["nextDoseAt"]


def test_switching_target(server: Server) -> None:
    """切り替え先は自分のほかの記録に限る。ごみ箱に入れるか完全に消すと、見えなくなる。"""
    api, stranger = server.member("stop-switch"), server.member("stop-stranger")
    old, new, trashed = add(api), add(api, name="新しい薬"), add(api)
    api("delete", "/prescriptions/{id}", id=trashed["id"])
    foreign = add(stranger)
    for body in (
        stopping("switched", old),
        stopping("switched", trashed),
        stopping("switched", foreign),
        stopping("switched", {"id": 999_999}),
        stopping("doctor", new),
        {**stopping(), "reason": "unknown"},
        {"status": "stopped"},
    ):
        assert change(api, old, body) == 400
    assert change(api, old, stopping("switched", new)) == 204
    target = item_of(api, old)["stopped"]["switchedTo"]
    assert target == {"id": new["id"], "recordedOn": "2026-04-02", "medications": ["新しい薬"]}

    api("delete", "/prescriptions/{id}", id=new["id"])
    assert item_of(api, old)["stopped"]["switchedTo"] is None
    api("post", "/trash/{id}/restoration", id=new["id"])
    assert item_of(api, old)["stopped"]["switchedTo"] == target
    api("delete", "/prescriptions/{id}", id=new["id"])
    assert api("delete", "/trash/{id}", id=new["id"]).status_code == 204
    assert item_of(api, old)["stopped"]["reason"] == "switched"
    # やめた薬の記録も、完全に消せる。
    api("delete", "/prescriptions/{id}", id=old["id"])
    assert api("delete", "/trash/{id}", id=old["id"]).status_code == 204
    item = old["medications"][0]["id"]
    assert query(server.container, f"select 1 from medication_status_changes where medication_id = {item}") == []


def test_only_taken_medications_can_be_stopped(server: Server) -> None:
    """他人の薬には触れない。未購入の薬、数えていない薬、飲み終わった薬は、やめるものがない。"""
    api, stranger = server.member("stop-states"), server.member("stop-other")
    record = add(api)
    for body in (stopping(), TAKING):
        assert change(stranger, record, body) == 404
        assert change(server.admin, record, body) == 404
    for changes in ({"acquired": False}, {"tracking": None}, {"totalOverride": "0"}):
        assert change(api, add(api, **changes), stopping()) == 400
    assert item_of(api, record)["stopped"] is None


def test_repeated_requests_leave_one_entry(server: Server) -> None:
    """同じ操作が重なっても、履歴は 1 行だけ増える。先に選んだ理由を残す。"""
    api = server.member("stop-race")
    record = add(api)
    item = record["medications"][0]["id"]
    history = f"select status, reason from medication_status_changes where medication_id = {item} order by id"
    assert change(api, record, TAKING) == 204
    assert query(server.container, history) == []
    for body in (stopping("recovered"), TAKING):
        with ThreadPoolExecutor() as pool:
            assert set(pool.map(change, [api] * 5, [record] * 5, [body] * 5)) == {204}
    assert query(server.container, history) == [
        {"status": "stopped", "reason": "recovered"},
        {"status": "resumed", "reason": None},
    ]


def test_whole_record_is_stopped_and_resumed(server: Server) -> None:
    """処方の単位では、飲んでいる薬だけをやめ、まとめてやめた薬だけを再開する（R-17a）。"""
    api, stranger = server.member("stop-all"), server.member("stop-all-other")
    items = [medication(name=name, dosage=scheduled()) for name in ("先にやめた薬", "飲んでいる薬", "未購入の薬")]
    items[2]["acquired"] = False
    record = api("post", "/prescriptions", prescription(medications=items)).json()

    def change_all(body: dict[str, Any], by: Api = api) -> int:
        return by("put", "/prescriptions/{id}/status", body, id=record["id"]).status_code

    def states() -> list[bool | None]:
        """薬ごとに、まとめてやめたか、1 つだけやめたか、やめていないか。"""
        medications = api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"]
        return [one["stopped"] and one["stopped"]["together"] for one in medications]

    assert change(api, record, stopping()) == 204
    for by in (stranger, server.admin):
        assert change_all(stopping(), by) == 404
    assert change_all(stopping("switched", record)) == 400
    for _ in range(2):
        assert change_all(stopping("recovered")) == 204
        assert states() == [False, True, None]
    for _ in range(2):
        assert change_all(TAKING) == 204
        assert states() == [False, None, None]
    # まとめてやめた薬も、1 つだけ再開できる。
    assert change_all(stopping()) == 204
    item = record["medications"][1]["id"]
    assert api("put", "/medications/{id}/status", TAKING, id=item).status_code == 204
    assert states() == [False, None, None]


def test_overlapping_medications(server: Server) -> None:
    """ほかの記録で今も飲んでいる、同じ名前の薬だけを返す（R-17c）。"""
    api, stranger = server.member("stop-overlap"), server.member("stop-overlap-other")

    def overlaps(record: dict[str, Any]) -> list[dict[str, Any]]:
        return api("get", "/prescriptions/{id}/overlaps", id=record["id"]).json()["medications"]

    old, stopped, trashed = (add(api, name="テスト錠 １０ｍｇ") for _ in range(3))
    add(stranger, name="テスト錠10mg")
    add(api, name="テスト錠 5mg")
    add(api, name="テスト錠10mg", totalOverride="0")
    add(api, name="テスト錠10mg", tracking=None)
    change(api, stopped, stopping())
    api("delete", "/prescriptions/{id}", id=trashed["id"])
    new = add(api, name="テスト錠10MG")
    assert overlaps(new) == [
        {
            "id": old["medications"][0]["id"],
            "name": "テスト錠 １０ｍｇ",
            "prescriptionId": old["id"],
            "recordedOn": "2026-04-02",
            "hospital": "テスト病院",
        }
    ]
    # まだ買っていない薬に替えて、前の薬をやめさせない。
    assert overlaps(add(api, name="テスト錠10mg", acquired=False)) == []
    for by in (stranger, server.admin):
        assert by("get", "/prescriptions/{id}/overlaps", id=new["id"]).status_code == 404


def test_added_medication_is_marked(server: Server) -> None:
    """登録した後から足した薬が分かる（R-17b）。足した薬だけが、新しく数え始める。"""
    api = server.member("stop-added")
    record = add(api)
    kept = medication(id=record["medications"][0]["id"], dosage=scheduled())
    body = prescription(medications=[kept, medication(name="足した薬", dosage=scheduled(), totalOverride="4")])
    medications = api("put", "/prescriptions/{id}", body, id=record["id"]).json()["medications"]
    assert [(one["added"], one["stock"]["amount"]) for one in medications] == [(False, "14"), (True, "4")]
