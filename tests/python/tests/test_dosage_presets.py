"""名前を付けて保存した用法のテスト（R-11c）。"""

from typing import Any

import pytest

from conftest import Server
from data import as_needed, dose, medication, prescription, scheduled

PRESET = {"name": "朝夕食後", "icon": "morning", "dosage": scheduled()}
REST = {"name": "午後の休憩", "icon": "mug", "time": "15:00"}


def test_presets(server: Server) -> None:
    """用法を保存し、変えて、消せる。変えても、登録済みの薬は変わらない。"""
    api, neighbor = server.member("preset-owner"), server.member("preset-neighbor")
    first = api("post", "/dosage-presets", {**PRESET, "name": " 朝夕食後 "}).json()
    second = api("post", "/dosage-presets", {"name": "頭痛", "icon": "as_needed", "dosage": as_needed()}).json()
    assert first["name"] == "朝夕食後" and first["dosage"] == scheduled()
    record = api("post", "/prescriptions", prescription(medications=[medication(dosage=first["dosage"])])).json()

    assert api("post", "/dosage-presets", PRESET).json()["error"]["code"] == "dosage_name_taken"
    taken = api("put", "/dosage-presets/{id}", PRESET, id=second["id"])
    assert taken.json()["error"]["code"] == "dosage_name_taken"
    changed = {**PRESET, "icon": "bag", "dosage": scheduled(dose("wake"), mealRelation=None)}
    assert api("put", "/dosage-presets/{id}", changed, id=first["id"]).status_code == 204
    assert api("get", "/dosage-presets").json()["presets"] == [{**changed, "id": first["id"]}, second]
    assert api("get", "/prescriptions/{id}", id=record["id"]).json() == record
    assert neighbor("post", "/dosage-presets", PRESET).status_code == 201

    for preset in (first, second):
        assert api("delete", "/dosage-presets/{id}", id=preset["id"]).status_code == 204
    assert api("get", "/dosage-presets").json()["presets"] == []


def test_preset_keeps_timing(server: Server) -> None:
    """保存した用法が使う自分の時刻は消せない。ほかの人の時刻は使えない。"""
    api, stranger = server.member("preset-timing"), server.member("preset-timing-stranger")
    timing = api("post", "/timings", REST).json()
    preset = {**PRESET, "dosage": scheduled(dose(None, timing=timing["id"]))}
    saved = api("post", "/dosage-presets", preset).json()
    assert saved["dosage"]["doses"][0]["timing"]["name"] == "午後の休憩"
    assert api("delete", "/timings/{id}", id=timing["id"]).json()["error"]["code"] == "timing_in_use"
    assert stranger("post", "/dosage-presets", preset).status_code == 400
    own = stranger("post", "/dosage-presets", PRESET).json()
    assert stranger("put", "/dosage-presets/{id}", preset, id=own["id"]).status_code == 400
    api("delete", "/dosage-presets/{id}", id=saved["id"])
    assert api("delete", "/timings/{id}", id=timing["id"]).status_code == 204


def test_only_owner_can_touch_presets(server: Server) -> None:
    """ほかの人の用法は、見ることも、変えることも、消すこともできない。管理者も例外にしない。"""
    owner = server.member("secret-preset")
    preset = owner("post", "/dosage-presets", {**PRESET, "name": "秘密の用法"}).json()
    for api in (server.admin, server.member("preset-stranger")):
        assert "秘密" not in api("get", "/dosage-presets").text
        for target in (preset["id"], 0, 999_999):
            assert api("put", "/dosage-presets/{id}", PRESET, id=target).status_code == 404
            assert api("delete", "/dosage-presets/{id}", id=target).status_code == 404
    anonymous = server.connect()
    assert anonymous("get", "/dosage-presets").status_code == 401
    assert anonymous("post", "/dosage-presets", PRESET).status_code == 401
    assert anonymous("put", "/dosage-presets/{id}", PRESET, id=preset["id"]).status_code == 401
    assert anonymous("delete", "/dosage-presets/{id}", id=preset["id"]).status_code == 401
    assert owner("get", "/dosage-presets").json()["presets"] == [preset]


@pytest.mark.parametrize(
    "change",
    [{"name": " "}, {"name": "あ" * 21}, {"icon": "tablet"}, {"dosage": None}, {"dosage": scheduled(doses=[])}],
)
def test_invalid_preset_is_rejected(server: Server, change: dict[str, Any]) -> None:
    """名前や中身のない用法を受け付けない。"""
    assert server.admin("post", "/dosage-presets", {**PRESET, **change}).status_code == 400
