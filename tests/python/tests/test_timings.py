"""服用の時刻の設定のテスト（R-11、ADR-0009）。"""

from typing import Any

import pytest

import clock
from conftest import Server

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

SETTINGS: dict[str, Any] = {
    "times": {"wake": "06:30", "morning": "07:30", "noon": "12:00", "evening": "18:30", "bedtime": "22:30"},
    "offsets": {
        "before_meal": 30,
        "just_before_meal": 5,
        "just_after_meal": 0,
        "after_meal": 30,
        "between_meals": 120,
        "before_bedtime": 30,
    },
    "overrides": [],
    "dayEnd": "25:00",
}


def change(part: str, **values: Any) -> dict[str, Any]:
    """初期の設定の、生活の時刻か間隔の一部だけを変える。"""
    return {**SETTINGS, part: {**SETTINGS[part], **values}}


def test_settings_are_kept_per_account(server: Server) -> None:
    """初期値から始まり、変えても、ほかの人には影響しない。"""
    api, neighbor = server.member("timing-owner"), server.member("timing-neighbor")
    assert api("get", "/timings").json()["settings"] == SETTINGS
    override = {"slot": "morning", "relation": "after_meal", "time": "08:15"}
    for changed in (
        change("times", bedtime="01:00"),
        {**SETTINGS, "dayEnd": "26:59"},
        {**SETTINGS, "overrides": [override]},
    ):
        assert api("put", "/account/timings", changed).status_code == 204
        assert api("get", "/timings").json()["settings"] == changed
    assert neighbor("get", "/timings").json()["settings"] == SETTINGS
    assert server.connect()("get", "/timings").status_code == 401
    assert server.connect()("put", "/account/timings", SETTINGS).status_code == 401


OVERRIDE = {"slot": "noon", "relation": "before_meal", "time": "11:00"}


@pytest.mark.parametrize(
    "body",
    [
        change("times", bedtime="24:00"),
        {**SETTINGS, "dayEnd": "27:00"},
        {**SETTINGS, "dayEnd": None},
        change("times", wake="7:30"),
        change("times", wake="07:30\n"),
        change("times", wake=None),
        change("times", midnight="00:00"),
        {**SETTINGS, "times": {"wake": "06:30"}},
        change("offsets", after_meal=-1),
        change("offsets", after_meal=241),
        change("offsets", after_meal=0.5),
        {**SETTINGS, "overrides": [{**OVERRIDE, "slot": "wake"}]},
        {**SETTINGS, "overrides": [{**OVERRIDE, "relation": "unknown"}]},
        {**SETTINGS, "overrides": [OVERRIDE, {**OVERRIDE, "time": "11:10"}]},
        {},
    ],
)
def test_invalid_settings_are_rejected(server: Server, body: dict[str, Any]) -> None:
    """読めない時刻、決まっていない項目、矛盾する時刻を受け付けず、前の設定を残す。"""
    assert server.admin("put", "/account/timings", body).status_code == 400
    assert server.admin("get", "/timings").json()["settings"] == SETTINGS


REST = {"name": "午後の休憩", "icon": "mug", "time": "15:00"}


def test_own_timings(server: Server) -> None:
    """自分の時刻を足し、変えて、消せる。早い順に並び、同じ名前は 2 つ作れない。"""
    api, neighbor = server.member("rest-owner"), server.member("rest-neighbor")
    late = api("post", "/timings", REST).json()
    early = api("post", "/timings", {**REST, "name": " 通勤前 ", "time": "07:45"}).json()
    assert early["name"] == "通勤前"
    assert api("get", "/timings").json()["own"] == [early, late]
    assert api("post", "/timings", REST).json()["error"]["code"] == "timing_name_taken"
    assert api("put", "/timings/{id}", REST, id=early["id"]).json()["error"]["code"] == "timing_name_taken"
    # 時刻だけを変えるときに、自分の名前と重なったことにしない。
    assert api("put", "/timings/{id}", {**REST, "time": "07:00"}, id=late["id"]).status_code == 204
    assert api("get", "/timings").json()["own"] == [{**late, "time": "07:00"}, early]
    # 0 時を過ぎた時刻は、1 日の終わりまでなら前の日の分なので最後に、過ぎればその日の最初に並ぶ。
    night = neighbor("post", "/timings", {**REST, "name": "夜ふかし", "time": "01:00"}).json()
    rest = neighbor("post", "/timings", REST).json()
    assert neighbor("get", "/timings").json()["own"] == [rest, night]
    neighbor("put", "/account/timings", {**SETTINGS, "dayEnd": "24:30"})
    assert neighbor("get", "/timings").json()["own"] == [night, rest]
    assert api("delete", "/timings/{id}", id=late["id"]).status_code == 204
    assert api("get", "/timings").json()["own"] == [early]


@pytest.mark.parametrize("change", [{"name": " "}, {"name": "あ" * 21}, {"icon": "tablet"}, {"time": "24:00"}])
def test_invalid_own_timing_is_rejected(server: Server, change: dict[str, Any]) -> None:
    """名前のない時刻や、読めない時刻を受け付けない。"""
    assert server.admin("post", "/timings", {**REST, **change}).status_code == 400
    assert server.admin("get", "/timings").json()["own"] == []


def test_only_owner_can_touch_timings(server: Server) -> None:
    """ほかの人の時刻は、見ることも、変えることも、消すこともできない。管理者も例外にしない。"""
    owner = server.member("secret-timing")
    timing = owner("post", "/timings", {**REST, "name": "秘密の時刻"}).json()
    for api in (server.admin, server.member("timing-stranger")):
        assert "秘密" not in api("get", "/timings").text
        for target in (timing["id"], 0, 999_999):
            assert api("put", "/timings/{id}", REST, id=target).status_code == 404
            assert api("delete", "/timings/{id}", id=target).status_code == 404
    anonymous = server.connect()
    assert anonymous("post", "/timings", REST).status_code == 401
    assert anonymous("put", "/timings/{id}", REST, id=timing["id"]).status_code == 401
    assert anonymous("delete", "/timings/{id}", id=timing["id"]).status_code == 401
    assert owner("get", "/timings").json()["own"] == [timing]
