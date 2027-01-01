"""記録の登録、修正、権限のテスト。"""

import pytest

from conftest import Server
from data import medication, own_unit, prescription, self_purchase


def test_prescription_round_trip(server: Server) -> None:
    """登録した内容を、後から読んで直せる。"""
    api = server.member("round-trip")
    created = api("post", "/prescriptions", prescription())
    assert created.status_code == 201
    record = created.json()
    assert record["conditions"] == ["花粉症"]
    assert record["payments"] == {"hospitalYen": 1200, "pharmacyYen": 0, "totalYen": 1200}
    assert record["medications"][0]["totalAmount"] == "10.5"

    first = medication(id=record["medications"][0]["id"], name="直した薬")
    change = prescription(
        conditions=["頭痛", "花粉症"],
        hospitalPaidYen=None,
        pharmacyPaidYen=None,
        medications=[first, medication(name="足した薬", unit=own_unit("吸入"))],
    )
    assert api("put", "/prescriptions/{id}", change, id=record["id"]).status_code == 200
    saved = api("get", "/prescriptions/{id}", id=record["id"]).json()
    assert [item["name"] for item in saved["medications"]] == ["直した薬", "足した薬"]
    assert sorted(saved["conditions"]) == ["花粉症", "頭痛"]
    # 未入力の合計を 0 円にしない。
    assert saved["payments"]["totalYen"] is None

    # 一覧にない単位は、自分の単位として足す。
    assert api("get", "/units").json()["units"][-1]["name"] == "吸入"
    choices = api("get", "/choices").json()
    assert choices["hospitals"] == ["テスト病院"]


@pytest.mark.parametrize(
    ("changes", "total"),
    [
        # 浮動小数点では 0.30000000000000004 になる組み合わせ。
        ({"doseAmount": "0.1", "days": 3}, "0.3"),
        ({"doseAmount": "0.00001", "days": 1}, "0.00001"),
        ({"dosageForm": "as_needed", "doseAmount": "2", "days": 10}, "20"),
        # 外用の用量は全量なので、日数を掛けない。
        ({"dosageForm": "external", "doseAmount": "50", "days": 7}, "50"),
        ({"doseAmount": "3", "days": None}, None),
        ({"doseAmount": "3", "days": None, "totalOverride": "24"}, "24"),
    ],
)
def test_total_amount(server: Server, changes: dict, total: str | None) -> None:
    """総量を、剤形ごとの用量の意味に従って、誤差なしで計算する。"""
    body = prescription(medications=[medication(**changes)])
    assert server.admin("post", "/prescriptions", body).json()["medications"][0]["totalAmount"] == total


def test_otc_can_be_bought_later(server: Server) -> None:
    """日付のない未購入の市販薬を登録し、後から購入済にできる。"""
    api = server.member("buyer")
    api("post", "/prescriptions", prescription())
    otc = self_purchase(medication(kind="otc", acquired=False))
    record = api("post", "/prescriptions", otc).json()
    [item] = record["medications"]
    assert record["recordedOn"] is None
    assert item["acquired"] is False
    # これから買うものなので、日付がなくても一覧の先頭に出る。
    assert [record["kind"] for record in api("get", "/prescriptions").json()["prescriptions"]] == [
        "self_purchase",
        "visit",
    ]
    for acquired in (True, True, False):
        assert api("put", "/medications/{id}/acquisition", {"acquired": acquired}, id=item["id"]).status_code == 200
        latest = api("get", "/prescriptions").json()["prescriptions"][0]["medications"][0]
        assert latest["acquired"] is acquired


def test_visit_mixes_prescription_and_otc(server: Server) -> None:
    """1 回の受診に処方薬と市販薬を混ぜて登録でき、市販薬の金額も合計に入る（R-02、R-06、R-06a）。"""
    api = server.member("mixer")
    bought = medication(kind="otc", name="目薬", shop="テストドラッグ", purchasedOn="2026-04-05", paidYen=980)
    # 処方薬と同じ薬局で受け取った市販薬は、店も金額も空のままにする。
    same_shop = medication(kind="otc", name="のど飴")
    record = api("post", "/prescriptions", prescription(medications=[medication(), bought, same_shop])).json()
    assert [item["kind"] for item in record["medications"]] == ["prescription", "otc", "otc"]
    stored = record["medications"][1]
    assert (stored["shop"], stored["purchasedOn"], stored["paidYen"]) == ("テストドラッグ", "2026-04-05", 980)
    assert record["medications"][2]["shop"] is None
    assert record["payments"] == {"hospitalYen": 1200, "pharmacyYen": 0, "totalYen": 2180}
    # 市販薬を別の日に買っても、受診の記録の日付は変わらない。
    assert record["recordedOn"] == "2026-04-02"
    assert api("get", "/choices").json()["pharmacies"] == ["テストドラッグ", "テスト薬局"]

    # 市販薬を処方薬に直したら、店と金額も消える。
    items = [medication(id=item["id"], name=item["name"]) for item in record["medications"]]
    saved = api("put", "/prescriptions/{id}", prescription(medications=items), id=record["id"]).json()
    assert [item["paidYen"] for item in saved["medications"]] == [None, None, None]
    assert saved["payments"]["totalYen"] == 1200


def test_records_are_ordered_by_date(server: Server) -> None:
    """自己購入は最も新しい購入日で、受診の記録と一緒に並ぶ。"""
    api = server.member("sorter")

    def otc(day: str | None) -> dict:
        return medication(kind="otc", purchasedOn=day)

    for body in (
        self_purchase(otc("2026-04-10"), otc("2026-03-01"), otc(None)),
        prescription(visitedOn="2026-04-05", dispensedOn=None),
        self_purchase(otc("2026-04-01")),
    ):
        assert api("post", "/prescriptions", body).status_code == 201
    dates = [record["recordedOn"] for record in api("get", "/prescriptions").json()["prescriptions"]]
    assert dates == ["2026-04-10", "2026-04-05", "2026-04-01"]


@pytest.mark.parametrize(
    "body",
    [
        # 自己購入に、処方薬や受診の項目を混ぜる。
        self_purchase(medication()),
        self_purchase(medication(kind="otc"), medication()),
        self_purchase(medication(kind="otc"), hospital="テスト病院"),
        self_purchase(medication(kind="otc"), visitedOn="2026-04-01"),
        self_purchase(medication(kind="otc"), pharmacyPaidYen=0),
        # 処方薬に、市販薬の項目を付ける。
        prescription(medications=[medication(shop="テストドラッグ")]),
        prescription(medications=[medication(purchasedOn="2026-04-01")]),
        prescription(medications=[medication(paidYen=0)]),
        # 誤った値や、前の版の種類。
        prescription(medications=[medication(kind="otc", paidYen=-1)]),
        prescription(medications=[medication(kind="otc", purchasedOn="2026-02-30")]),
        prescription(medications=[medication(kind="other")]),
        prescription(kind="otc"),
    ],
)
def test_kinds_cannot_be_mixed_up(server: Server, body: dict) -> None:
    """記録と薬の種類に合わない入力を断る。"""
    assert server.admin("post", "/prescriptions", body).status_code == 400


def test_invalid_input_changes_nothing(server: Server) -> None:
    """誤った入力を断り、途中まで保存した内容も残さない。"""
    api = server.member("careless")
    record = api("post", "/prescriptions", prescription()).json()
    for body in (
        prescription(visitedOn=None, dispensedOn=None),
        prescription(medications=[medication(doseAmount="1.123456")]),
        prescription(medications=[medication(doseAmount="-1")]),
        prescription(medications=[]),
        prescription(visitedOn="2026-02-30"),
        prescription(medications=[medication(id=record["medications"][0]["id"])]),
    ):
        assert api("post", "/prescriptions", body).status_code == 400
    assert len(api("get", "/prescriptions").json()["prescriptions"]) == 1

    # 登録済みの薬を入力から落としても、黙って消さない。
    missing = prescription(note="変えた", medications=[medication(name="別の薬")])
    response = api("put", "/prescriptions/{id}", missing, id=record["id"])
    assert response.json()["error"]["code"] == "medication_missing"
    assert api("get", "/prescriptions/{id}", id=record["id"]).json() == record


def test_records_are_private(server: Server) -> None:
    """本人のほかは、管理者でも記録を見られず、存在も分からない（R-41）。"""
    owner = server.member("record-owner")
    record = owner("post", "/prescriptions", prescription(hospital="秘密の病院", conditions=["秘密の病名"])).json()
    item = record["medications"][0]["id"]
    for other in (server.admin, server.member("stranger")):
        assert other("get", "/prescriptions/{id}", id=record["id"]).status_code == 404
        assert other("put", "/prescriptions/{id}", prescription(), id=record["id"]).status_code == 404
        assert other("put", "/medications/{id}/acquisition", {"acquired": False}, id=item).status_code == 404
        assert record["id"] not in [r["id"] for r in other("get", "/prescriptions").json()["prescriptions"]]
        assert "秘密" not in other("get", "/choices").text
    anonymous = server.connect()
    assert anonymous("get", "/prescriptions").status_code == 401
    assert anonymous("get", "/choices").status_code == 401
    assert owner("get", "/prescriptions/{id}", id=record["id"]).json() == record
