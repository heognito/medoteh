"""記録の共有のテスト（R-42 から R-44、R-49、ADR-0018）。編集は `test_share_editing.py` で試す。"""

from datetime import timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest

import clock
from conftest import MEMBER_PASSWORD, Server, ago, docker, log_in
from contract import Api
from data import dose, medication, prescription, scheduled, self_purchase
from test_stock import rewind

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES

TOKYO = ZoneInfo("Asia/Tokyo")
HIDDEN = {"conditions": "none", "payments": "none", "schedule": "none", "stock": "none", "note": "none"}


def share(login_name: str | None = None, **changes: Any) -> dict[str, Any]:
    """すべての記録の、処方の内容だけを見せる共有。

    Args:
        login_name: 相手のログイン名。省略すると、直すときの入力になる。
        changes: 置き換える項目。`items` は見せる項目、`edit` は編集も許す項目の一覧。
    """
    items, edit = changes.pop("items", ()), changes.pop("edit", ())
    return {
        **({"loginName": login_name} if login_name else {}),
        "whole": True,
        "prescriptionIds": [],
        "conditionIds": [],
        "institutionIds": [],
        "fromDay": None,
        "toDay": None,
        "permissions": {"content": "view", **HIDDEN, **dict.fromkeys(items, "view"), **dict.fromkeys(edit, "edit")},
        "deletable": False,
        "mail": "none",
        "expiresOn": None,
        **changes,
    }


def pair(server: Server, name: str) -> tuple[Api, Api, int]:
    """持ち主と、相手と、持ち主の ID を返す。相手のログイン名は `<name>-viewer` とする。"""
    return server.member(name), server.member(f"{name}-viewer"), server.id_of(name)


def give(owner: Api, login_name: str, **changes: Any) -> int:
    """共有を作り、その ID を返す。"""
    assert owner("post", "/shares", share(login_name, **changes)).status_code == 204
    return owner("get", "/shares").json()["shares"][-1]["id"]


def add(api: Api, body: dict[str, Any] | None = None) -> dict[str, Any]:
    """記録を登録して返す。"""
    response = api("post", "/prescriptions", body or prescription())
    assert response.status_code == 201
    return response.json()


def seen(viewer: Api, owner_id: int) -> list[int] | int:
    """相手に見える記録の ID。手帳そのものが見えなければ、応答のステータス。"""
    response = viewer("get", "/handbooks/{id}/prescriptions", id=owner_id)
    return [one["id"] for one in response.json()["prescriptions"]] if response.is_success else response.status_code


def error_of(response: Any) -> str:
    """失敗の種類を返す。"""
    return response.json()["error"]["code"]


def test_nothing_is_shared_at_first(server: Server) -> None:
    """共有がなければ、管理者にも見えない。いない人の手帳と、区別できない（R-41）。"""
    owner, viewer, owner_id = pair(server, "private")
    record = add(owner)
    for other in (viewer, server.admin):
        assert other("get", "/handbooks").json()["handbooks"] == []
        assert other("get", "/prescriptions/{id}", id=record["id"]).status_code == 404
        for target in (owner_id, 99999):
            assert other("get", "/handbooks/{id}/prescriptions", id=target).status_code == 404
            assert other("get", "/handbooks/{id}/today", id=target).status_code == 404
            assert other("put", "/handbooks/{id}", {"name": "母"}, id=target).status_code == 404
            assert other("delete", "/handbooks/{id}", id=target).status_code == 404
    # 自分の手帳は、共有を受けた手帳ではない。
    assert owner("put", "/handbooks/{id}", {"name": "私"}, id=owner_id).status_code == 404


def test_only_allowed_items_are_returned(server: Server) -> None:
    """許可しない項目は、値を消すのではなく、項目ごと応答に含めない（ADR-0018）。"""
    owner, viewer, owner_id = pair(server, "items")
    otc = medication(kind="otc", name="市販薬", shop="テストドラッグ", purchasedOn="2026-04-03", paidYen=980)
    counted = medication(dosage=scheduled(), totalOverride="100")
    record = add(owner, prescription(note="秘密のメモ", medications=[counted, otc]))
    grant = give(owner, "items-viewer")

    def read() -> dict[str, Any]:
        one = viewer("get", "/prescriptions/{id}", id=record["id"]).json()
        # 一覧と 1 件で、見える項目が違ってはならない。
        assert viewer("get", "/handbooks/{id}/prescriptions", id=owner_id).json()["prescriptions"] == [one]
        return one

    base = read()
    assert base["owner"] == owner_id and base["can"] == {"edit": [], "manage": False, "delete": False}
    assert base["hospital"] == "テスト病院" and base["medications"][1]["shop"] == "テストドラッグ"
    assert not {"conditions", "payments", "note", "hasOriginal"} & base.keys()
    assert not {"stock", "stopped", "fixedTimeZone", "paidYen"} & base["medications"][0].keys()
    assert "paidYen" not in base["medications"][1]
    assert viewer("get", "/handbooks/{id}/today", id=owner_id).json()["doses"] == []

    # 1 つずつ許可し、その項目だけが増えることを確かめる。
    added = {
        "conditions": ({"conditions"}, set()),
        "payments": ({"payments"}, {"paidYen"}),
        "schedule": (set(), {"stopped", "fixedTimeZone"}),
        "stock": (set(), {"stock"}),
        "note": ({"note"}, set()),
    }
    for item, (record_keys, medicine_keys) in added.items():
        assert owner("put", "/shares/{id}", share(items=[item]), id=grant).status_code == 204
        one = read()
        assert one.keys() - base.keys() == record_keys, item
        assert one["medications"][0].keys() - base["medications"][0].keys() == medicine_keys, item
    owner("put", "/shares/{id}", share(items=["stock"]), id=grant)
    # 残量だけの相手に、次の回の時刻や、押し忘れを伝えない。
    assert not {"nextDoseAt", "untaken", "waiting"} & read()["medications"][0]["stock"].keys()
    # 原文があることは、すべてを見せても伝えない（R-24a）。
    owner("put", "/shares/{id}", share(items=list(HIDDEN)), id=grant)
    assert "hasOriginal" not in read()
    assert viewer("get", "/prescriptions/{id}/original", id=record["id"]).status_code == 404


def test_shared_records_cannot_be_changed(server: Server) -> None:
    """すべてを見せた相手でも、何も変えられない。"""
    owner, viewer, owner_id = pair(server, "readonly")
    record = add(owner, prescription(medications=[medication(dosage=scheduled(), totalOverride="100")]))
    give(owner, "readonly-viewer", items=list(HIDDEN))
    target, item = record["id"], record["medications"][0]["id"]
    stop = {"status": "stopped", "reason": "recovered", "switchedTo": None}
    body = prescription(medications=[medication(id=item)])
    at = viewer("get", "/handbooks/{id}/today", id=owner_id).json()
    calls = [
        ("put", "/prescriptions/{id}", body, target),
        ("delete", "/prescriptions/{id}", None, target),
        ("put", "/prescriptions/{id}/status", stop, target),
        ("get", "/prescriptions/{id}/overlaps", None, target),
        ("put", "/medications/{id}/status", stop, item),
        ("put", "/medications/{id}/acquisition", {"acquired": False}, item),
        ("put", "/medications/{id}/stock", {"amount": "1", "firstDoseAt": None}, item),
        ("put", "/medications/{id}/time-zone", {"timeZone": "Asia/Tokyo"}, item),
        ("post", "/medications/{id}/doses", {"amount": "1"}, item),
    ]
    for method, path, value, id in calls:
        assert viewer(method, path, value, id=id).status_code == 403, path
    for one in at["doses"]:
        taken = {"doses": [{"medicationId": item, "key": one["key"], "at": one["at"]}]}
        assert viewer("post", "/doses", taken).status_code == 403
    for method, path in (("post", "/trash/{id}/restoration"), ("delete", "/trash/{id}")):
        assert viewer(method, path, id=target).status_code == 404
    assert owner("get", "/prescriptions/{id}", id=target).json() == record
    # 相手の一覧や、入力の候補には混ざらない。
    assert viewer("get", "/prescriptions").json() == {"prescriptions": []}
    assert viewer("get", "/choices").json() == {"conditions": [], "hospitals": [], "pharmacies": []}
    assert viewer("get", "/today").json()["doses"] == []


def test_scope(server: Server) -> None:
    """選んだものの、どれかに当てはまる記録だけを見せる（R-43）。"""
    owner, viewer, owner_id = pair(server, "scope")
    cold = add(owner, prescription(conditions=["風邪"], hospital="A 病院", pharmacy="B 薬局", dispensedOn="2026-01-10"))
    pain = add(owner, prescription(conditions=["頭痛", "風邪"], hospital="C 病院", dispensedOn="2026-02-10"))
    shop = medication(kind="otc", shop="D ドラッグ", purchasedOn="2026-03-10")
    bought = add(owner, self_purchase(shop))
    planned = add(owner, self_purchase(medication(kind="otc", acquired=False, tracking=None)))
    ids = {"cold": cold["id"], "pain": pain["id"], "bought": bought["id"], "planned": planned["id"]}
    choices = owner("get", "/shares").json()["choices"]
    condition = {one["name"]: one["id"] for one in choices["conditions"]}
    place = {one["name"]: one["id"] for one in choices["institutions"]}
    some = {"whole": False}
    cases: list[tuple[dict[str, Any], set[str]]] = [
        ({}, {"cold", "pain", "bought", "planned"}),
        ({**some, "conditionIds": [condition["風邪"]]}, {"cold", "pain"}),
        ({**some, "conditionIds": [condition["頭痛"]]}, {"pain"}),
        ({**some, "institutionIds": [place["A 病院"]]}, {"cold"}),
        ({**some, "institutionIds": [place["B 薬局"], place["C 病院"]]}, {"cold", "pain"}),
        ({**some, "institutionIds": [place["D ドラッグ"]]}, {"bought"}),
        ({**some, "prescriptionIds": [ids["planned"]]}, {"planned"}),
        ({**some, "prescriptionIds": [ids["bought"]], "conditionIds": [condition["頭痛"]]}, {"pain", "bought"}),
        # 日付は両端を含む。日付のない記録は、絞ると入らない。
        ({"fromDay": "2026-02-10"}, {"pain", "bought"}),
        ({"toDay": "2026-02-10"}, {"cold", "pain"}),
        ({"fromDay": "2026-01-11", "toDay": "2026-02-09"}, set()),
        ({**some, "conditionIds": [condition["風邪"]], "toDay": "2026-01-31"}, {"cold"}),
        ({**some, "prescriptionIds": [ids["planned"]], "fromDay": "2000-01-01"}, set()),
    ]
    grant = give(owner, "scope-viewer")
    for changes, expected in cases:
        assert owner("put", "/shares/{id}", share(**changes), id=grant).status_code == 204
        assert set(seen(viewer, owner_id)) == {ids[name] for name in expected}, changes
        for name, id in ids.items():
            status = viewer("get", "/prescriptions/{id}", id=id).status_code
            assert status == (200 if name in expected else 404), (changes, name)


def test_widest_permission_wins(server: Server) -> None:
    """同じ相手に複数あれば、記録と項目ごとに広いほうを使う。範囲の違う記録には広げない。"""
    owner, viewer, owner_id = pair(server, "merge")
    first, second = add(owner, prescription(note="1")), add(owner, prescription(note="2"))
    give(owner, "merge-viewer", items=["payments"])
    give(owner, "merge-viewer", whole=False, prescriptionIds=[first["id"]], items=["note"])
    shown = {
        one["id"]: one for one in viewer("get", "/handbooks/{id}/prescriptions", id=owner_id).json()["prescriptions"]
    }
    assert "note" in shown[first["id"]] and "payments" in shown[first["id"]]
    assert "note" not in shown[second["id"]] and "payments" in shown[second["id"]]
    # 同じ人からの共有は、1 つの手帳にまとめる。
    assert len(viewer("get", "/handbooks").json()["handbooks"]) == 1


def test_expiry(server: Server) -> None:
    """期限の日までは見える。日付は、持ち主のタイムゾーンで決める（R-44）。"""
    owner, viewer, owner_id = pair(server, "expiry")
    record = add(owner)
    now = clock.now()
    grant = give(owner, "expiry-viewer", expiresOn=f"{now.astimezone(TOKYO):%Y-%m-%d}")
    assert seen(viewer, owner_id) == [record["id"]]
    owner("put", "/shares/{id}", share(expiresOn=f"{now.astimezone(TOKYO) - timedelta(days=1):%Y-%m-%d}"), id=grant)
    assert owner("get", "/shares").json()["shares"][0]["expired"]
    assert seen(viewer, owner_id) == 404 and viewer("get", "/handbooks").json()["handbooks"] == []
    assert viewer("get", "/prescriptions/{id}", id=record["id"]).status_code == 404
    # 日付が必ず違う 2 つの場所に移し、同じ期限の結果が変わることを確かめる。
    early, late = ZoneInfo("Etc/GMT+12"), ZoneInfo("Etc/GMT-14")
    owner("put", "/shares/{id}", share(expiresOn=f"{now.astimezone(early):%Y-%m-%d}"), id=grant)
    for zone, expected in ((early, [record["id"]]), (late, 404)):
        server.container.sql("update users set time_zone = ? where id = ?", zone.key, owner_id)
        assert seen(viewer, owner_id) == expected


def test_revoked_and_trashed_records_disappear(server: Server) -> None:
    """共有をやめるか、記録をごみ箱に入れると、すぐに見えなくなる（R-45）。"""
    owner, viewer, owner_id = pair(server, "revoke")
    record, other = add(owner), add(owner)
    grant = give(owner, "revoke-viewer")
    owner("delete", "/prescriptions/{id}", id=record["id"])
    assert seen(viewer, owner_id) == [other["id"]]
    assert viewer("get", "/prescriptions/{id}", id=record["id"]).status_code == 404
    owner("post", "/trash/{id}/restoration", id=record["id"])
    assert set(seen(viewer, owner_id)) == {record["id"], other["id"]}
    assert owner("delete", "/shares/{id}", id=grant).status_code == 204
    assert seen(viewer, owner_id) == 404
    assert viewer("get", "/prescriptions/{id}", id=other["id"]).status_code == 404


def test_purged_target_does_not_widen_the_scope(server: Server) -> None:
    """範囲に選んだ記録や病名を完全に消しても、「すべて」の共有には変わらない。"""
    owner, viewer, owner_id = pair(server, "purged-scope")
    target, other = add(owner, prescription(conditions=["風邪"])), add(owner, prescription(conditions=["頭痛"]))
    [cold] = [one["id"] for one in owner("get", "/shares").json()["choices"]["conditions"] if one["name"] == "風邪"]
    give(owner, "purged-scope-viewer", whole=False, conditionIds=[cold], prescriptionIds=[target["id"]])
    assert seen(viewer, owner_id) == [target["id"]]
    owner("delete", "/prescriptions/{id}", id=target["id"])
    assert owner("delete", "/trash/{id}", id=target["id"]).status_code == 204
    [left] = owner("get", "/shares").json()["shares"]
    assert (left["whole"], left["conditionIds"], left["prescriptionIds"]) == (False, [], [])
    assert seen(viewer, owner_id) == []
    assert viewer("get", "/prescriptions/{id}", id=other["id"]).status_code == 404


def test_only_the_owner_controls_a_share(server: Server) -> None:
    """相手も、ほかの人も、共有を見たり変えたりできない。他人のものを範囲に選べない。"""
    owner, viewer, owner_id = pair(server, "control")
    stranger = server.member("control-stranger")
    record, foreign = add(owner), add(stranger)
    grant = give(owner, "control-viewer")
    for other in (viewer, stranger, server.admin):
        assert other("get", "/shares").json()["shares"] == []
        assert other("put", "/shares/{id}", share(items=list(HIDDEN)), id=grant).status_code == 404
        assert other("delete", "/shares/{id}", id=grant).status_code == 404
    choices = stranger("get", "/shares").json()["choices"]
    for wrong in (
        {"prescriptionIds": [foreign["id"]]},
        {"prescriptionIds": [record["id"], 99999]},
        {"conditionIds": [choices["conditions"][0]["id"]]},
        {"institutionIds": [choices["institutions"][0]["id"]]},
    ):
        assert owner("post", "/shares", share("control-viewer", whole=False, **wrong)).status_code == 400
        assert owner("put", "/shares/{id}", share(whole=False, **wrong), id=grant).status_code == 400
    # 断られた変更は、一部だけ残ったりしない。
    [kept] = owner("get", "/shares").json()["shares"]
    assert kept["whole"] and seen(viewer, owner_id) == [record["id"]]
    # 受けた共有を、さらに別の人へ渡せない。
    given = share("control-stranger", whole=False, prescriptionIds=[record["id"]])
    assert viewer("post", "/shares", given).status_code == 400


@pytest.mark.parametrize(
    "wrong",
    [
        {"whole": False},
        {"whole": True, "prescriptionIds": [1]},
        {"fromDay": "2026-02-01", "toDay": "2026-01-31"},
        {"expiresOn": "2026-02-30"},
        {"permissions": {"content": "none", **HIDDEN}},
        {"permissions": {"content": "view", **HIDDEN, "note": "edit"}},
        {"permissions": {"content": "view", **HIDDEN, "conditions": "edit", "schedule": "edit"}},
        {"permissions": {"content": "edit", **HIDDEN}},
        {"permissions": {"content": "view"}},
        {"deletable": None},
        {"mail": "with_names"},
        {"mail": "without_names", "permissions": {"content": "view", **HIDDEN, "stock": "view"}},
        {"mail": "always", "items": ["schedule"]},
    ],
)
def test_wrong_input_is_rejected(server: Server, wrong: dict[str, Any]) -> None:
    """意味の決まらない範囲と、使えない権限の組み合わせを断る（ADR-0018）。"""
    assert server.admin("post", "/shares", share("nobody", **wrong)).status_code == 400


def test_recipient_must_exist(server: Server) -> None:
    """いない人、停止中の人、自分には共有できない。続けて間違えると待たせる（S-33）。"""
    owner = server.member("finder")
    stopped = server.create("finder-stopped")
    server.admin("patch", "/users/{id}", {"disabled": True}, id=stopped)
    server.member("Finder-Friend")
    assert error_of(owner("post", "/shares", share("finder"))) == "invalid_request"
    assert error_of(owner("post", "/shares", share("finder-stopped"))) == "share_user_not_found"
    # 大文字と小文字は区別しない。正しい名前は、間違いに数えない。
    for _ in range(6):
        give(owner, "finder-friend")
    assert owner("get", "/shares").json()["shares"][0]["loginName"] == "Finder-Friend"
    for _ in range(4):
        assert error_of(owner("post", "/shares", share("finder-nobody"))) == "share_user_not_found"
    for name in ("finder-nobody", "finder-friend"):
        assert error_of(owner("post", "/shares", share(name))) == "too_many_attempts"


def test_sharing_needs_recent_verification(server: Server) -> None:
    """盗まれたセッションだけでは、共有を作ったり変えたりできない（S-10）。"""
    owner = server.member("verified")
    server.member("verified-viewer")
    grant = give(owner, "verified-viewer")
    expire = "update sessions set verified_at = ? where user_id = ?"
    server.container.sql(expire, ago(minutes=11), server.id_of("verified"))
    for method, path, body, id in (
        ("post", "/shares", share("verified-viewer"), None),
        ("put", "/shares/{id}", share(items=["note"]), grant),
        ("delete", "/shares/{id}", None, grant),
    ):
        assert error_of(owner(method, path, body, id=id)) == "reauthentication_required"
    assert owner("get", "/shares").status_code == 200
    anonymous = server.connect()
    for path in ("/shares", "/handbooks"):
        assert anonymous("get", path).status_code == 401


def test_display_name_belongs_to_the_viewer(server: Server) -> None:
    """表示名は、付けた人だけに見える。共有が残る間は覚え、なくなったら消す（R-49）。"""
    owner, viewer, owner_id = pair(server, "named")
    other = server.member("named-other")
    first, second = give(owner, "named-viewer"), give(owner, "named-viewer")
    give(owner, "named-other")
    assert viewer("put", "/handbooks/{id}", {"name": "  母  "}, id=owner_id).status_code == 204
    [handbook] = viewer("get", "/handbooks").json()["handbooks"]
    assert [one["id"] for one in handbook.pop("mails")] == [first, second]
    assert handbook == {"id": owner_id, "loginName": "named", "name": "母", "timeZone": None, "newRecord": None}
    assert other("get", "/handbooks").json()["handbooks"][0]["name"] is None
    assert owner("get", "/session").json()["user"]["loginName"] == "named"
    assert "母" not in owner("get", "/shares").text + owner("get", "/account/history").text
    for wrong in ("", "あ" * 51):
        assert viewer("put", "/handbooks/{id}", {"name": wrong}, id=owner_id).status_code == 400

    owner("delete", "/shares/{id}", id=first)
    assert viewer("get", "/handbooks").json()["handbooks"][0]["name"] == "母"
    viewer("put", "/handbooks/{id}", {"name": None}, id=owner_id)
    assert viewer("get", "/handbooks").json()["handbooks"][0]["name"] is None
    viewer("put", "/handbooks/{id}", {"name": "母"}, id=owner_id)
    owner("delete", "/shares/{id}", id=second)
    give(owner, "named-viewer")
    assert viewer("get", "/handbooks").json()["handbooks"][0]["name"] is None


def test_viewer_can_leave(server: Server) -> None:
    """相手は、受けた共有を自分で外せる。持ち主の履歴に残るが、相手の端末は見せない。"""
    owner, viewer, owner_id = pair(server, "leaver")
    other = server.member("leaver-other")
    for name in ("leaver-viewer", "leaver-viewer", "leaver-other"):
        give(owner, name)
    assert viewer("delete", "/handbooks/{id}", id=owner_id).status_code == 204
    assert seen(viewer, owner_id) == 404 and seen(other, owner_id) == []
    assert [one["loginName"] for one in owner("get", "/shares").json()["shares"]] == ["leaver-other"]
    entry = owner("get", "/account/history").json()["entries"][0]
    assert (entry["action"], entry["byOther"], entry["address"], entry["device"]) == ("share_left", False, "", "")
    assert viewer("get", "/account/history").json()["entries"][0]["action"] == "share_left"


def test_stopped_and_deleted_accounts(server: Server) -> None:
    """持ち主を停止するか削除すると見えなくなる。完全に消すと、どちら側の共有も残らない。"""
    owner, viewer, owner_id = pair(server, "stopped")
    record = add(owner)
    give(owner, "stopped-viewer")
    viewer("put", "/handbooks/{id}", {"name": "父"}, id=owner_id)
    give(viewer, "stopped", items=["note"])
    server.admin("patch", "/users/{id}", {"disabled": True}, id=owner_id)
    assert seen(viewer, owner_id) == 404
    server.admin("patch", "/users/{id}", {"disabled": False}, id=owner_id)
    assert seen(viewer, owner_id) == [record["id"]]
    server.admin("delete", "/users/{id}", id=owner_id)
    assert seen(viewer, owner_id) == 404 and viewer("get", "/handbooks").json()["handbooks"] == []

    server.container.sql("update users set deleted_at = 1 where id = ?", owner_id)
    purge = (
        "Promise.all(['db/client.ts', 'services/purge.ts'].map((file) => import('/app/src/server/' + file)))"
        ".then(([{ getDatabase }, { purgeExpired }]) => console.log(purgeExpired(getDatabase()).accounts))"
    )
    assert docker("exec", server.container.id, "node", "-e", purge) == "1"
    assert viewer("get", "/shares").json()["shares"] == []
    assert log_in(server.connect(), "stopped-viewer", MEMBER_PASSWORD).status_code == 204


def test_today_uses_the_owners_clock(server: Server) -> None:
    """今日の回は、持ち主の時刻と設定で作る。答えを求める知らせと、記録の操作は、相手に出さない。"""
    owner, viewer, owner_id = pair(server, "clock")
    owner("put", "/account/time-zone", {"name": "Asia/Bangkok", "auto": False})
    viewer("put", "/account/time-zone", {"name": "America/New_York", "auto": False})
    owner("put", "/account/stock", {"manual": True, "overdueMinutes": 30})
    item = medication(dosage=scheduled(dose("morning"), dose("evening")), totalOverride="100")
    record = add(owner, prescription(medications=[item]))
    server.container.sql(
        "update stock_entries set created_at = created_at - 172800000 where medication_id = ?",
        record["medications"][0]["id"],
    )
    rewind(server, record, days=2)
    grant = give(owner, "clock-viewer", items=["schedule"])
    assert viewer("get", "/handbooks").json()["handbooks"][0]["timeZone"] == "Asia/Bangkok"
    own, shared = owner("get", "/today").json(), viewer("get", "/handbooks/{id}/today", id=owner_id).json()
    assert shared["day"] == own["day"] and len(own["doses"]) == 2
    assert [one["at"] for one in shared["doses"]] == [one["at"] for one in own["doses"]]
    assert all(one["medication"]["manageable"] for one in own["doses"])
    assert not any(one["medication"]["manageable"] for one in shared["doses"])
    assert shared["differences"] == shared["closeDoses"] == [] and not shared["timesMoved"]
    # 予定を見せるのをやめると、タイムゾーンも伝えない。
    owner("put", "/shares/{id}", share(items=["stock"]), id=grant)
    assert viewer("get", "/handbooks").json()["handbooks"][0]["timeZone"] is None
    assert viewer("get", "/handbooks/{id}/today", id=owner_id).json()["doses"] == []


def test_switched_record_stays_within_the_scope(server: Server) -> None:
    """切り替え先が範囲の外なら、その薬の名前を伝えない。ほかの人の記録は、切り替え先に選べない。"""
    owner, viewer, owner_id = pair(server, "switched")
    taken = medication(dosage=scheduled(), totalOverride="100")
    before = add(owner, prescription(medications=[taken]))
    after = add(owner, prescription(medications=[medication(name="範囲外の薬")]))
    stop = {"status": "stopped", "reason": "switched", "switchedTo": after["id"]}
    assert owner("put", "/prescriptions/{id}/status", stop, id=before["id"]).status_code == 204
    give(owner, "switched-viewer", whole=False, prescriptionIds=[before["id"]], items=["schedule"])
    shown = viewer("get", "/prescriptions/{id}", id=before["id"])
    stopped = shown.json()["medications"][0]["stopped"]
    assert stopped["reason"] == "switched" and stopped["switchedTo"] is None and "範囲外の薬" not in shown.text

    own = add(viewer, prescription(medications=[taken]))
    wrong = {**stop, "switchedTo": before["id"]}
    assert viewer("put", "/prescriptions/{id}/status", wrong, id=own["id"]).status_code == 400
