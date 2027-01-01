"""手動の管理のテスト（R-13、R-15、ADR-0013）。"""

from datetime import timedelta
from typing import Any

import clock
from conftest import Server
from contract import Api
from data import as_needed, medication, prescription, scheduled
from test_stock import add, edit, item_of, query, rewind, settle, stock_of

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES


def set_manual(api: Api, manual: Any = True, overdue: Any = 120) -> int:
    """手動の管理と、押し忘れとみなすまでの時間を変え、ステータスを返す。"""
    return api("put", "/account/stock", {"manual": manual, "overdueMinutes": overdue}).status_code


def amounts(api: Api, record: dict[str, Any]) -> tuple[str, str | None]:
    """自動と手動の残量。"""
    stock = stock_of(api, record)
    return stock["amount"], stock["manualAmount"]


def ledger(server: Server, record: dict[str, Any], name: str = "manual") -> list[tuple[int, str]]:
    """台帳の行を、足した順に返す。"""
    item = record["medications"][0]["id"]
    rows = query(
        server.container,
        f"select amount, reason from stock_entries where medication_id = {item} and ledger = '{name}' order by id",
    )
    return [(row["amount"], row["reason"]) for row in rows]


def test_manual_stock_is_off_at_first(server: Server) -> None:
    """初めは OFF で、手動の台帳に何も書かない（R-15）。設定は本人だけのもので、決まった値だけを受け付ける。"""
    api = server.member("manual-off")
    assert api("get", "/session").json()["user"]["stock"] == {"manual": False, "overdueMinutes": 120}
    record = add(api)
    assert amounts(api, record) == ("14", None)
    settle(server, clock.now() + timedelta(days=1))
    assert ledger(server, record) == []
    for value in (None, 1, "true"):
        assert set_manual(api, value) == 400
    assert set_manual(server.connect()) == 401
    foreign = {"origin": "https://example.com"}
    assert (
        api.client.put(
            "/api/v1/account/stock", json={"manual": True, "overdueMinutes": 120}, headers=foreign
        ).status_code
        == 403
    )
    assert set_manual(api) == 204
    assert api("get", "/session").json()["user"]["stock"] == {"manual": True, "overdueMinutes": 120}
    assert server.admin("get", "/session").json()["user"]["stock"] == {"manual": False, "overdueMinutes": 120}


def test_overdue_minutes(server: Server) -> None:
    """押し忘れとみなすまでの時間は、決まった値だけを受け付け、OFF でも覚える。変えても残量は変わらない（R-14）。"""
    api = server.member("manual-overdue")
    for wrong in (0, 45, -30, "120", 120.5, None):
        assert set_manual(api, True, wrong) == 400
    assert api("put", "/account/stock", {"manual": True}).status_code == 400
    assert set_manual(api) == 204
    record = add(api)
    settle(server, clock.now() + timedelta(days=1))
    assert set_manual(api, True, 720) == 204
    assert amounts(api, record) == ("12", "14")
    assert set_manual(api, False, 30) == 204
    assert api("get", "/session").json()["user"]["stock"] == {"manual": False, "overdueMinutes": 30}
    assert server.admin("get", "/session").json()["user"]["stock"]["overdueMinutes"] == 120


def test_manual_stock_starts_from_automatic(server: Server) -> None:
    """ON にするたびに、自動の残量から始める。OFF の間は見せず、履歴は残す。"""
    api = server.member("manual-switch")
    record = add(api)
    settle(server, clock.now() + timedelta(days=1))
    assert set_manual(api) == 204
    assert amounts(api, record) == ("12", "12")
    # 予定の時刻には、自動の残量だけが減る。
    settle(server, clock.now() + timedelta(days=2))
    assert amounts(api, record) == ("10", "12")
    # 同じ設定をもう一度送っても、数えた残量を捨てない。
    assert set_manual(api) == 204
    assert amounts(api, record) == ("10", "12")

    assert set_manual(api, False) == 204
    assert amounts(api, record) == ("10", None)
    settle(server, clock.now() + timedelta(days=3))
    assert set_manual(api) == 204
    assert amounts(api, record) == ("8", "8")
    assert ledger(server, record) == [(1_200_000, "start"), (-400_000, "start")]


def test_new_and_unscheduled_medications(server: Server) -> None:
    """ON の間に登録した薬も、手動の残量を持つ。頓服と、自動で減らない薬は持たない（ADR-0013）。"""
    api = server.member("manual-new")
    set_manual(api)
    items = [
        medication(name="予定あり", dosage=scheduled()),
        medication(name="頓服", dosageForm="as_needed", dosage=as_needed()),
        medication(name="文だけ"),
        medication(name="数えない", dosage=scheduled(), tracking=None),
        medication(name="未購入", dosage=scheduled(), acquired=False),
    ]
    record = api("post", "/prescriptions", prescription(medications=items)).json()
    stocks = [item["stock"] for item in record["medications"]]
    assert [stock and stock["manualAmount"] for stock in stocks] == ["14", None, None, None, None]


def test_corrections_move_both(server: Server) -> None:
    """実数を入れると両方がその数になる。総量の訂正では、どちらも同じだけ動く。"""
    api = server.member("manual-correct")
    set_manual(api)
    record = add(api, totalOverride="20")
    settle(server, clock.now() + timedelta(days=1))
    assert amounts(api, record) == ("18", "20")
    edit(api, record, totalOverride="25")
    assert amounts(api, record) == ("23", "25")
    edit(api, record, totalOverride="1")
    assert amounts(api, record) == ("0", "1")
    item = record["medications"][0]["id"]
    api("put", "/medications/{id}/stock", {"amount": "9.5", "firstDoseAt": None}, id=item)
    assert amounts(api, record) == ("9.5", "9.5")


def test_changed_dosage_starts_manual_stock(server: Server) -> None:
    """文だけの用法を、時刻の決まった用法に変えたら、その時点の自動の残量から始める。戻したら見せない。"""
    api = server.member("manual-dosage")
    set_manual(api)
    record = add(api, dosage=None, totalOverride="10")
    assert amounts(api, record) == ("10", None)
    edit(api, record, totalOverride="10")
    assert amounts(api, record) == ("10", "10")
    edit(api, record, dosage=None, totalOverride="12")
    assert amounts(api, record) == ("12", None)
    edit(api, record, totalOverride="12")
    assert amounts(api, record) == ("12", "12")


def test_returned_medication(server: Server) -> None:
    """未購入に戻すと両方を 0 にし、もう一度購入済にすると、総量から始める（R-15a）。"""
    api = server.member("manual-return")
    set_manual(api)
    record = add(api)
    settle(server, clock.now() + timedelta(days=1))
    item = record["medications"][0]["id"]
    api("put", "/medications/{id}/acquisition", {"acquired": False}, id=item)
    assert item_of(api, record)["stock"] is None
    for name in ("auto", "manual"):
        assert sum(amount for amount, _ in ledger(server, record, name)) == 0
    api("put", "/medications/{id}/acquisition", {"acquired": True}, id=item)
    assert amounts(api, record) == ("14", "14")


def test_restored_record_has_no_stale_stock(server: Server) -> None:
    """ごみ箱にある間に OFF と ON を切り替えても、戻した薬の 2 つの残量はそろう。"""
    api = server.member("manual-trash")
    set_manual(api)
    record = add(api)
    rewind(server, record, days=1)
    settle(server, clock.now())
    assert amounts(api, record) == ("12", "14")
    api("delete", "/prescriptions/{id}", id=record["id"])
    set_manual(api, False)
    set_manual(api)
    api("post", "/trash/{id}/restoration", id=record["id"])
    assert amounts(api, record) == ("12", "12")
