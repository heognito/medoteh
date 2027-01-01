"""単位の一覧と、利用者が足す単位のテスト（R-04、R-04a）。"""

from typing import Any

import pytest

from conftest import Server
from contract import Api
from data import medication, own_unit, prescription

SPOON = {"name": "さじ", "icon": "spoon"}


def own(api: Api) -> list[dict[str, Any]]:
    """自分で足した単位を返す。"""
    return [unit for unit in api("get", "/units").json()["units"] if unit["group"] == "own"]


def test_shared_units_come_first(server: Server) -> None:
    """共通の単位を決まった順に並べ、自分の単位を足した順に続ける。"""
    api = server.member("unit-lister")
    first = api("post", "/units", {"name": " さじ ", "icon": "spoon"}).json()
    api("post", "/units", {"name": "吸入", "icon": "spray"})
    units = api("get", "/units").json()["units"]
    codes = "tablet capsule packet dose grain pill sheet tube gram milliliter piece drop use".split()
    # 共通の単位の名前は、画面が言語に合わせて付ける。
    assert [(unit["code"], unit["name"]) for unit in units[:13]] == [(code, None) for code in codes]
    assert [(unit["code"], unit["name"]) for unit in units[13:]] == [(None, "さじ"), (None, "吸入")]
    assert [unit["group"] for unit in units] == ["common"] * 10 + ["other"] * 3 + ["own"] * 2
    # 初めからある単位は、それぞれ違うアイコンを持つ。
    assert len({unit["icon"] for unit in units[:13]}) == 13
    assert units[13] == first


def test_changing_unit_changes_medicines(server: Server) -> None:
    """単位を変えると、登録済みの薬の表示も変わる。使っている間は消せない。"""
    api = server.member("unit-editor")
    unit = api("post", "/units", SPOON).json()
    record = api("post", "/prescriptions", prescription(medications=[medication(unit=own_unit("さじ"))])).json()
    assert record["medications"][0]["unit"]["icon"] == "spoon"

    # アイコンだけを変えるときに、自分の名前と重なったことにしない。
    assert api("put", "/units/{id}", {**SPOON, "icon": "cup"}, id=unit["id"]).status_code == 204
    assert api("put", "/units/{id}", {"name": "杯", "icon": "cup"}, id=unit["id"]).status_code == 204
    [item] = api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"]
    assert item["unit"] == {**own_unit("杯"), "icon": "cup"}

    # ごみ箱の記録は元に戻せるので、使っているものとして数える。
    api("delete", "/prescriptions/{id}", id=record["id"])
    assert api("delete", "/units/{id}", id=unit["id"]).json()["error"]["code"] == "unit_in_use"
    api("delete", "/trash/{id}", id=record["id"])
    # 記録を完全に消しても、設定として足した単位は残る。
    assert [entry["name"] for entry in own(api)] == ["杯"]
    assert api("delete", "/units/{id}", id=unit["id"]).status_code == 204
    assert own(api) == []


def test_names_do_not_overlap(server: Server) -> None:
    """共通の単位とも、自分のほかの単位とも、同じ名前にできない。ほかの人の名前とは重なってよい。"""
    api, neighbor = server.member("unit-namer"), server.member("unit-neighbor")
    api("post", "/units", SPOON)
    other = api("post", "/units", {"name": "杯", "icon": "cup"}).json()
    for name in ("錠", "さじ", " さじ"):
        taken = {"name": name, "icon": "cup"}
        assert api("post", "/units", taken).json()["error"]["code"] == "unit_name_taken"
        assert api("put", "/units/{id}", taken, id=other["id"]).json()["error"]["code"] == "unit_name_taken"
    assert neighbor("post", "/units", SPOON).status_code == 201


def test_shared_name_means_shared_unit(server: Server) -> None:
    """共通の単位の名前で書かれた薬には、共通の単位を付ける。同じ名前の自分の単位は作らない。"""
    api = server.member("unit-reader")
    record = api("post", "/prescriptions", prescription(medications=[medication(unit=own_unit("カプセル"))])).json()
    assert record["medications"][0]["unit"] == {"code": "capsule", "name": None, "icon": "capsule"}
    assert own(api) == []


@pytest.mark.parametrize(
    "unit",
    [
        {"code": None, "name": None},
        {"code": "tablet", "name": "さじ"},
        {"code": "unknown", "name": None},
        {"code": None, "name": "あ" * 21},
        "錠",
    ],
)
def test_invalid_unit_reference_is_rejected(server: Server, unit: Any) -> None:
    """コードと名前のどちらか 1 つだけを受け付ける。"""
    record = prescription(medications=[medication(unit=unit)])
    assert server.admin("post", "/prescriptions", record).status_code == 400


@pytest.mark.parametrize(
    "change",
    [{"name": " "}, {"name": "あ" * 21}, {"icon": "unknown"}, {"icon": "<svg onload=alert(1)>"}, {"icon": None}],
)
def test_invalid_unit_is_rejected(server: Server, change: dict[str, Any]) -> None:
    """名前のない単位や、用意していないアイコンを受け付けない。"""
    assert server.admin("post", "/units", {**SPOON, **change}).status_code == 400
    assert own(server.admin) == []


def test_only_owner_can_touch_units(server: Server) -> None:
    """ほかの人の単位も共通の単位も、変えたり消したりできない。管理者も例外にしない。"""
    owner = server.member("unit-owner")
    unit = owner("post", "/units", {"name": "秘密の単位", "icon": "cup"}).json()
    shared = owner("get", "/units").json()["units"][0]
    for api in (server.admin, server.member("unit-stranger")):
        assert "秘密" not in api("get", "/units").text
        for target in (unit["id"], shared["id"], 0, 999_999):
            assert api("put", "/units/{id}", SPOON, id=target).status_code == 404
            assert api("delete", "/units/{id}", id=target).status_code == 404
    assert owner("delete", "/units/{id}", id=shared["id"]).status_code == 404
    anonymous = server.connect()
    assert anonymous("get", "/units").status_code == 401
    assert anonymous("post", "/units", SPOON).status_code == 401
    assert anonymous("put", "/units/{id}", SPOON, id=unit["id"]).status_code == 401
    assert anonymous("delete", "/units/{id}", id=unit["id"]).status_code == 401
    assert own(owner) == [unit]
