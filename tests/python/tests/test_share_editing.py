"""ほかの人の手帳の編集と削除のテスト（R-42、R-46、R-49、ADR-0018）。"""

from typing import Any

import pytest

from conftest import Server
from contract import Api
from data import as_needed, medication, prescription, scheduled, self_purchase
from test_shares import HIDDEN, add, error_of, give, pair, seen, share

STOP = {"status": "stopped", "reason": "recovered", "switchedTo": None}
MANAGED = ("content", "schedule", "stock")
ALL = ("content", *HIDDEN)
# 内容だけを編集できる相手が送る入力。ほかの項目は、値を知らないので省く。
UNKNOWN = ("conditions", "hospitalPaidYen", "pharmacyPaidYen", "note")


def counted(**changes: Any) -> dict[str, Any]:
    """残量が 100 錠の、決まった時に飲む薬。"""
    return medication(dosage=scheduled(), totalOverride="100", **changes)


def content_only(*medications: dict[str, Any], **changes: Any) -> dict[str, Any]:
    """処方の内容だけの入力。薬の金額も省く。"""
    body = {key: value for key, value in prescription(**changes).items() if key not in UNKNOWN}
    kept = [{key: value for key, value in one.items() if key != "paidYen"} for one in medications]
    return {**body, "medications": kept}


def read(api: Api, id: int) -> dict[str, Any]:
    """記録を 1 件読む。"""
    return api("get", "/prescriptions/{id}", id=id).json()


def actions(api: Api) -> list[tuple[str, str | None]]:
    """履歴のうち、共有の相手の操作の、種類と行った人。新しい順。"""
    entries = api("get", "/account/history").json()["entries"]
    return [(one["action"], one.get("by")) for one in entries if one["action"].startswith("shared_record_")]


def test_content_editor_keeps_what_they_cannot_see(server: Server) -> None:
    """内容だけを編集できる相手が保存しても、見えない病名、金額、メモは変わらない。"""
    owner, viewer, _ = pair(server, "editor")
    record = add(owner, prescription(note="秘密", medications=[counted()]))
    give(owner, "editor-viewer", edit=["content"], items=["schedule"])
    target, item = record["id"], record["medications"][0]["id"]
    kept = counted(id=item, name="直した薬", tracking=None)
    saved = viewer("put", "/prescriptions/{id}", content_only(kept, hospital="別の病院"), id=target)
    assert saved.status_code == 200 and saved.json()["can"] == {"edit": ["content"], "manage": False, "delete": False}
    after = read(owner, target)
    assert after["hospital"] == "別の病院" and after["medications"][0]["name"] == "直した薬"
    for name in ("conditions", "payments", "note"):
        assert after[name] == record[name], name
    assert after["medications"][0]["stock"]["amount"] == record["medications"][0]["stock"]["amount"]

    # 許可のない項目は、空にする値でも、今と同じ値でも断る。黙って捨てない。
    for name, value in (("conditions", []), ("note", ""), ("hospitalPaidYen", None), ("pharmacyPaidYen", 0)):
        body = {**content_only(kept), name: value}
        assert viewer("put", "/prescriptions/{id}", body, id=target).status_code == 403, name
    for changes in ({"paidYen": None}, {"acquired": False}, {"tracking": {"firstDoseAt": None}}):
        body = content_only(kept)
        body["medications"][0].update(changes)
        assert viewer("put", "/prescriptions/{id}", body, id=target).status_code == 403, changes
    # 種類を変えると、見えない金額が消えてしまう。
    empty = dict.fromkeys(("visitedOn", "dispensedOn", "hospital", "pharmacy"))
    swapped = content_only(medication(id=item, kind="otc", tracking=None), kind="self_purchase", **empty)
    assert viewer("put", "/prescriptions/{id}", swapped, id=target).status_code == 403
    assert viewer("delete", "/prescriptions/{id}", id=target).status_code == 403
    assert read(owner, target) == after


def test_each_item_is_edited_separately(server: Server) -> None:
    """服薬、残量、購入と中止は、それぞれに要る項目の編集が許されたときだけ変えられる。"""
    owner, viewer, owner_id = pair(server, "separate")
    owner("put", "/account/stock", {"manual": True, "overdueMinutes": 30})
    needed = medication(
        dosageForm="as_needed", dosage=as_needed(dailyLimit=None, intervalHours=None), totalOverride="100"
    )
    record = add(owner, prescription(medications=[counted(), needed]))
    regular, spare = (one["id"] for one in record["medications"])
    grant = give(owner, "separate-viewer")
    calls: dict[str, tuple[str, str, Any, int, set[str]]] = {
        "taken": ("post", "/medications/{id}/doses", {"amount": "1"}, spare, {"schedule"}),
        "count": ("put", "/medications/{id}/stock", {"amount": "50", "firstDoseAt": None}, regular, {"stock"}),
        "zone": ("put", "/medications/{id}/time-zone", {"timeZone": "Asia/Tokyo"}, regular, set(MANAGED)),
        "buy": ("put", "/medications/{id}/acquisition", {"acquired": True}, regular, set(MANAGED)),
        "stop": ("put", "/medications/{id}/status", STOP, regular, set(MANAGED)),
        "resume": ("put", "/medications/{id}/status", {"status": "taking"}, regular, set(MANAGED)),
    }
    for edit in (["schedule"], ["stock"], ["schedule", "stock"], ["content", "schedule"], list(MANAGED)):
        assert owner("put", "/shares/{id}", share(edit=edit), id=grant).status_code == 204
        for name, (method, path, body, id, needs) in calls.items():
            allowed = needs <= set(edit)
            response = viewer(method, path, body, id=id)
            assert response.is_success if allowed else response.status_code == 403, (edit, name, response.text)
        today = viewer("get", "/handbooks/{id}/today", id=owner_id).json()
        assert all(one["medication"]["manageable"] == ("schedule" in edit) for one in today["doses"])
    # 飲んだ記録で減る残量は、残量を編集できない相手の操作でも減る。
    spares = [one for one in read(owner, record["id"])["medications"] if one["id"] == spare]
    assert spares[0]["stock"]["amount"] == "96"


def test_deletion_needs_its_own_permission(server: Server) -> None:
    """記録の削除は、編集とは別に許可する。相手が消した記録は、持ち主のごみ箱に入り、持ち主だけが扱える（R-46）。"""
    owner, viewer, owner_id = pair(server, "deleter")
    record = add(owner)
    grant = give(owner, "deleter-viewer", edit=ALL)
    assert viewer("delete", "/prescriptions/{id}", id=record["id"]).status_code == 403
    # 見せるだけの相手にも、削除だけを許可できる。
    owner("put", "/shares/{id}", share(deletable=True), id=grant)
    assert read(viewer, record["id"])["can"] == {"edit": [], "manage": False, "delete": True}
    assert viewer("delete", "/prescriptions/{id}", id=record["id"]).status_code == 204
    assert seen(viewer, owner_id) == [] and viewer("get", "/trash").json() == {"records": []}
    for method, path in (("post", "/trash/{id}/restoration"), ("delete", "/trash/{id}")):
        assert viewer(method, path, id=record["id"]).status_code == 404
    assert actions(owner) == [("shared_record_deleted", "deleter-viewer")] and actions(viewer) == []
    assert owner("post", "/trash/{id}/restoration", id=record["id"]).status_code == 204
    assert seen(viewer, owner_id) == [record["id"]]


def test_deletion_stays_within_the_scope(server: Server) -> None:
    """範囲の広い閲覧の共有と、範囲の狭い削除の共有を合わせても、狭いほうの外は消せない。"""
    owner, viewer, _ = pair(server, "narrow")
    inside, outside = add(owner), add(owner)
    give(owner, "narrow-viewer", edit=ALL)
    give(owner, "narrow-viewer", whole=False, prescriptionIds=[inside["id"]], deletable=True)
    assert viewer("delete", "/prescriptions/{id}", id=outside["id"]).status_code == 403
    assert viewer("delete", "/prescriptions/{id}", id=inside["id"]).status_code == 204


def test_edit_cannot_change_what_is_shared(server: Server) -> None:
    """編集で、自分に見えなくなる変更も、権限が増える変更も断る（S-36）。"""
    owner, viewer, _ = pair(server, "mover")
    record = add(owner, prescription(conditions=["花粉症"], note="秘密", medications=[counted()]))
    other = add(owner, prescription(conditions=["頭痛"], hospital="別の病院"))
    choices = owner("get", "/shares").json()["choices"]
    condition = {one["name"]: one["id"] for one in choices["conditions"]}
    place = {one["name"]: one["id"] for one in choices["institutions"]}
    editing = {"edit": ["content", "conditions"], "items": ["schedule"]}
    give(owner, "mover-viewer", whole=False, conditionIds=[condition["花粉症"]], toDay="2026-04-30", **editing)
    # この病院の記録だけは、メモも見せて、削除も許している。
    give(owner, "mover-viewer", whole=False, institutionIds=[place["別の病院"]], items=["note"], deletable=True)
    kept = counted(id=record["medications"][0]["id"], tracking=None)
    base = {**content_only(kept), "conditions": ["花粉症"]}
    for changes in (
        {"conditions": ["頭痛"]},
        {"conditions": []},
        {"visitedOn": "2026-05-01", "dispensedOn": "2026-05-01"},
        {"hospital": "別の病院"},
    ):
        response = viewer("put", "/prescriptions/{id}", {**base, **changes}, id=record["id"])
        assert error_of(response) == "share_scope_changed", changes
    assert read(owner, record["id"]) == record and actions(owner) == []
    # 断った変更で作りかけた名前も残さない。範囲に関わらない変更はできる。
    assert owner("get", "/shares").json()["choices"] == choices
    renamed = {**base, "conditions": ["花粉症", "鼻炎"]}
    assert viewer("put", "/prescriptions/{id}", renamed, id=record["id"]).status_code == 200
    assert actions(owner) == [("shared_record_changed", "mover-viewer")]
    assert viewer("put", "/prescriptions/{id}", content_only(medication()), id=other["id"]).status_code == 403


@pytest.mark.parametrize(
    ("name", "changes", "status"),
    [
        ("whole", {"edit": ["content"], "items": ["schedule"]}, 201),
        ("view", {"items": list(HIDDEN)}, 403),
        ("doses", {"edit": ["schedule", "stock"]}, 403),
        ("from", {"edit": ALL, "fromDay": "2000-01-01"}, 403),
        ("to", {"edit": ALL, "toDay": "2100-01-01"}, 403),
        ("some", {"edit": ALL, "whole": False, "prescriptionIds": None}, 403),
        ("expired", {"edit": ALL, "expiresOn": "2020-01-01"}, 404),
    ],
)
def test_who_may_add_records(server: Server, name: str, changes: dict[str, Any], status: int) -> None:
    """記録を足せるのは、範囲と日付に制限がなく、内容を編集できる共有だけとする。"""
    owner, viewer, owner_id = pair(server, f"adder-{name}")
    first = add(owner)
    if "prescriptionIds" in changes:
        changes = {**changes, "prescriptionIds": [first["id"]]}
    give(owner, f"adder-{name}-viewer", **changes)
    body = content_only(medication(acquired=False, tracking=None))
    response = viewer("post", "/handbooks/{id}/prescriptions", body, id=owner_id)
    assert response.status_code == status
    handbooks = viewer("get", "/handbooks").json()["handbooks"]
    added = {"edit": ["content"], "manage": False} if status == 201 else None
    assert [one["newRecord"] for one in handbooks] == ([] if status == 404 else [added])
    assert len(owner("get", "/prescriptions").json()["prescriptions"]) == (2 if status == 201 else 1)
    assert actions(owner) == ([("shared_record_added", f"adder-{name}-viewer")] if status == 201 else [])
    stranger = server.member(f"adder-{name}-other")
    assert stranger("post", "/handbooks/{id}/prescriptions", body, id=owner_id).status_code == 404


def test_added_record_belongs_to_the_owner(server: Server) -> None:
    """足した記録は持ち主のものになり、許可のない項目は書けない。"""
    owner, viewer, owner_id = pair(server, "keeper")
    grant = give(owner, "keeper-viewer", edit=["content"], items=["schedule"])
    plain = medication(acquired=False, tracking=None)

    def post(body: dict[str, Any]) -> Any:
        return viewer("post", "/handbooks/{id}/prescriptions", body, id=owner_id)

    for name, value in (("conditions", ["風邪"]), ("note", "x"), ("hospitalPaidYen", 1)):
        assert post({**content_only(plain), name: value}).status_code == 403, name
    # 購入済みにすると残量を数え始めるので、残量も編集できる相手だけに許す。
    assert post(content_only(medication())).status_code == 403
    assert owner("get", "/prescriptions").json() == {"prescriptions": []}
    created = post(content_only(plain)).json()
    assert created["owner"] == owner_id
    own = read(owner, created["id"])
    assert own["owner"] is None and own["conditions"] == [] and own["note"] == ""
    assert viewer("get", "/prescriptions").json() == {"prescriptions": []}

    owner("put", "/shares/{id}", share(edit=ALL), id=grant)
    full = post(prescription(medications=[counted()], conditions=["風邪"]))
    assert full.status_code == 201 and full.json()["medications"][0]["stock"]["amount"] == "100"
    assert post(self_purchase(medication(kind="otc", paidYen=980))).status_code == 201
    # 相手の時刻は使えない。持ち主の時刻は使える。
    for api, expected in ((viewer, 400), (owner, 201)):
        timing = api("post", "/timings", {"name": "おやつ", "icon": "mug", "time": "15:00"}).json()["id"]
        dosage = scheduled({"slot": None, "timing": {"id": timing}, "amount": "1"})
        assert post(prescription(medications=[medication(dosage=dosage)])).status_code == expected


def test_choices_come_only_from_visible_records(server: Server) -> None:
    """候補には、見える記録に出てくる名前だけを出す。時刻は、予定を見せた相手にだけ返す。"""
    owner, viewer, owner_id = pair(server, "chooser")
    shop = {**self_purchase(medication(kind="otc", shop="見える店")), "conditions": ["風邪"]}
    visible = add(owner, shop)
    add(owner, prescription(conditions=["秘密の病気"], hospital="秘密の病院", pharmacy="秘密の薬局"))
    some = {"whole": False, "prescriptionIds": [visible["id"]]}
    grant = give(owner, "chooser-viewer", **some)

    def choices() -> Any:
        return viewer("get", "/handbooks/{id}/choices", id=owner_id).json()

    assert choices() == {"conditions": [], "hospitals": [], "pharmacies": ["見える店"]}
    assert viewer("get", "/handbooks/{id}/timings", id=owner_id).status_code == 403
    owner("put", "/shares/{id}", share(**some, items=["conditions", "schedule"]), id=grant)
    assert choices() == {"conditions": ["風邪"], "hospitals": [], "pharmacies": ["見える店"]}
    assert viewer("get", "/handbooks/{id}/timings", id=owner_id).json() == owner("get", "/timings").json()
    for other in (server.member("chooser-other"), server.admin):
        for path in ("/handbooks/{id}/choices", "/handbooks/{id}/timings"):
            assert other("get", path, id=owner_id).status_code == 404
