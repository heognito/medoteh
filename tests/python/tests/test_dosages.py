"""組み立てた用法のテスト（R-11a、R-11b、ADR-0009）。"""

from typing import Any

import pytest

import clock
from conftest import Server
from contract import Api
from data import as_needed, dose, medication, prescription, scheduled

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

REST = {"name": "午後の休憩", "icon": "mug", "time": "15:00"}


def register(api: Api, **changes: Any) -> dict[str, Any]:
    """薬が 1 つの受診を登録し、その薬を返す。"""
    response = api("post", "/prescriptions", prescription(medications=[medication(**changes)]))
    assert response.status_code == 201
    return response.json()["medications"][0]


@pytest.mark.parametrize(
    ("changes", "amount", "total"),
    [
        # 時刻ごとに違う量を足す。浮動小数点では 0.30000000000000004 になる組み合わせも使う。
        ({"dosage": scheduled(dose("morning", "0.1"), dose("evening", "0.2"))}, "0.3", "2.1"),
        # 量を決めていない回があれば、1 日量も総量も分からない。
        ({"dosage": scheduled(dose("morning"), dose("evening", None))}, None, None),
        # 飲む日が毎日でなくても、日数は飲む日の数を表す。
        ({"dosage": scheduled(dayRule="weekdays", weekdays=["mon", "thu"])}, "2", "14"),
        ({"dosageForm": "as_needed", "dosage": as_needed(amount="2"), "days": 5}, "2", "10"),
        # 外用の用量は全量なので、1 回の量とは別に入力した値を使う。
        ({"dosageForm": "external", "dosage": scheduled(dose("morning", None)), "doseAmount": "50"}, "50", "50"),
        ({"dosageForm": "external", "dosage": as_needed(situations=["itch"]), "doseAmount": "50"}, "50", "50"),
    ],
)
def test_dose_is_calculated(server: Server, changes: dict[str, Any], amount: str | None, total: str | None) -> None:
    """用法があれば、入力された 1 日量より、用法の量の合計を優先する。"""
    saved = register(server.admin, **{"doseAmount": "99", **changes})
    assert (saved["doseAmount"], saved["totalAmount"]) == (amount, total)
    assert saved["dosage"] == changes["dosage"]


def test_dosage_can_be_replaced(server: Server) -> None:
    """用法を変え、文だけの用法にも戻せる。補足の文は、組み立てた用法と一緒に残る。"""
    api = server.member("dosage-editor")
    record = api("post", "/prescriptions", prescription()).json()
    item = record["medications"][0]
    for dosage in (scheduled(), scheduled(dose("wake"), mealRelation=None), None):
        change = prescription(medications=[medication(id=item["id"], dosage=dosage, usage="多めの水で")])
        saved = api("put", "/prescriptions/{id}", change, id=record["id"]).json()["medications"][0]
        assert saved["dosage"] == dosage and saved["usage"] == "多めの水で"


def test_own_timing_in_dosage(server: Server) -> None:
    """自分の時刻を使える。名前を変えると表示も変わり、使っている間は消せない。"""
    api = server.member("dosage-timing")
    timing = api("post", "/timings", REST).json()
    dosage = scheduled(dose("morning"), dose(None, "2", timing=timing["id"]))
    record = api("post", "/prescriptions", prescription(medications=[medication(dosage=dosage)])).json()
    assert record["medications"][0]["doseAmount"] == "3"
    api("put", "/timings/{id}", {**REST, "name": "おやつ"}, id=timing["id"])
    [item] = api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"]
    assert item["dosage"]["doses"][1]["timing"] == {"id": timing["id"], "name": "おやつ", "icon": "mug"}

    # ごみ箱の記録は元に戻せるので、使っているものとして数える。
    api("delete", "/prescriptions/{id}", id=record["id"])
    assert api("delete", "/timings/{id}", id=timing["id"]).json()["error"]["code"] == "timing_in_use"
    api("delete", "/trash/{id}", id=record["id"])
    assert api("delete", "/timings/{id}", id=timing["id"]).status_code == 204


def test_timing_of_others_cannot_be_used(server: Server) -> None:
    """ほかの人の時刻の ID を送っても、名前を読めない。存在しない ID と同じに断る。"""
    owner, stranger = server.member("dosage-owner"), server.member("dosage-stranger")
    secret = owner("post", "/timings", {**REST, "name": "秘密の時刻"}).json()
    kept = stranger("post", "/prescriptions", prescription()).json()
    for target in (secret["id"], 999_999):
        body = prescription(medications=[medication(dosage=scheduled(dose(None, timing=target)))])
        assert stranger("post", "/prescriptions", body).status_code == 400
        body["medications"][0]["id"] = kept["medications"][0]["id"]
        assert stranger("put", "/prescriptions/{id}", body, id=kept["id"]).status_code == 400
    # 断った入力は、一部も保存しない。
    assert stranger("get", "/prescriptions").json()["prescriptions"] == [kept]


@pytest.mark.parametrize(
    "changes",
    [
        {"dosage": scheduled(doses=[])},
        {"dosage": scheduled(dose("morning"), dose("morning"))},
        {"dosage": scheduled(dose(None))},
        {"dosage": scheduled(dose("morning", timing=1))},
        {"dosage": scheduled(dose("midnight"))},
        {"dosage": scheduled(dose("morning", "-1"))},
        {"dosage": scheduled(dose("morning", "1.000001"))},
        {"dosage": scheduled(mealRelation="unknown")},
        {"dosage": scheduled(dayRule="weekdays")},
        {"dosage": scheduled(weekdays=["mon"])},
        {"dosage": scheduled(dayRule="weekdays", weekdays=["mon", "mon"])},
        {"dosage": {"kind": "unknown"}},
        {"dosage": "朝食後"},
        # 1 日量と 1 回量を取り違えないよう、剤形に合わない用法は断る。
        {"dosage": as_needed()},
        {"dosageForm": "as_needed", "dosage": scheduled()},
        {"dosageForm": "as_needed", "dosage": as_needed(situations=["pain", "pain"])},
        {"dosageForm": "as_needed", "dosage": as_needed(otherSituation=" ")},
        {"dosageForm": "as_needed", "dosage": as_needed(otherSituation="あ" * 51)},
        {"dosageForm": "as_needed", "dosage": as_needed(dailyLimit=0)},
        {"dosageForm": "as_needed", "dosage": as_needed(intervalHours=1.5)},
    ],
)
def test_invalid_dosage_is_rejected(server: Server, changes: dict[str, Any]) -> None:
    """意味の決まらない用法を受け付けない。"""
    body = prescription(medications=[medication(**changes)])
    assert server.admin("post", "/prescriptions", body).status_code == 400
