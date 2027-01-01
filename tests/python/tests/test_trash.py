"""記録の削除とごみ箱のテスト（R-45）。"""

from collections.abc import Callable
from datetime import datetime, timedelta

import clock
from conftest import Container, Server, ago, connect, docker, log_in, set_up
from contract import Api
from data import medication, prescription, self_purchase

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES


def add(api: Api, **changes) -> dict:
    """記録を登録して返す。"""
    response = api("post", "/prescriptions", prescription(**changes))
    assert response.status_code == 201
    return response.json()


def ids(api: Api) -> list[int]:
    """一覧に出る記録の ID を返す。"""
    return [record["id"] for record in api("get", "/prescriptions").json()["prescriptions"]]


def trashed(api: Api) -> list[int]:
    """ごみ箱に出る記録の ID を返す。"""
    return [record["id"] for record in api("get", "/trash").json()["records"]]


def test_trashed_record_can_be_restored(server: Server) -> None:
    """ごみ箱の記録は、見ることも変えることもできない。元に戻すと、すべての内容が戻る。"""
    api = server.member("restorer")
    record, other = add(api, note="メモ"), add(api)
    target = record["id"]
    # 消していない記録を、ごみ箱を通さずに完全に消すことはできない。
    assert api("delete", "/trash/{id}", id=target).status_code == 404
    assert api("post", "/trash/{id}/restoration", id=target).status_code == 404

    assert api("delete", "/prescriptions/{id}", id=target).status_code == 204
    assert ids(api) == [other["id"]]
    [entry] = api("get", "/trash").json()["records"]
    assert entry["id"] == target and entry["medications"] == ["テスト薬"] and entry["hospital"] == "テスト病院"
    left = datetime.fromisoformat(entry["purgeAt"]) - clock.now()
    assert timedelta(days=29, hours=23) < left <= timedelta(days=30, minutes=1)

    assert api("get", "/prescriptions/{id}", id=target).status_code == 404
    assert api("put", "/prescriptions/{id}", prescription(), id=target).status_code == 404
    item = record["medications"][0]["id"]
    assert api("put", "/medications/{id}/acquisition", {"acquired": False}, id=item).status_code == 404
    # 2 度消しても、残りの日数は延びない。
    assert api("delete", "/prescriptions/{id}", id=target).status_code == 404

    assert api("post", "/trash/{id}/restoration", id=target).status_code == 204
    assert trashed(api) == []
    assert api("get", "/prescriptions/{id}", id=target).json() == record


def test_purge_leaves_no_names(server: Server) -> None:
    """完全に消すと、ほかの記録で使っていない病名、病院、店も残らない。"""
    api, neighbor = server.member("purger"), server.member("neighbor")
    kept = add(api)
    otc = medication(kind="otc", shop="残る店")
    api("post", "/prescriptions", self_purchase(otc))
    secret = dict(hospital="秘密の病院", pharmacy="秘密の薬局", conditions=["秘密の病名", "花粉症"])
    items = [medication(), medication(kind="otc", shop="秘密の店")]
    record = add(api, **secret, medications=items)
    # ほかの利用者の同じ名前には触れない。
    add(neighbor, **secret)
    before = neighbor("get", "/choices").json()

    api("delete", "/prescriptions/{id}", id=record["id"])
    assert api("delete", "/trash/{id}", id=record["id"]).status_code == 204
    assert trashed(api) == []
    assert api("post", "/trash/{id}/restoration", id=record["id"]).status_code == 404
    choices = api("get", "/choices")
    assert "秘密" not in choices.text
    assert choices.json()["conditions"] == ["花粉症"]
    assert choices.json()["pharmacies"] == ["テスト薬局", "残る店"]
    assert api("get", "/prescriptions/{id}", id=kept["id"]).json() == kept
    assert neighbor("get", "/choices").json() == before

    entries = api("get", "/account/history")
    actions = [entry["action"] for entry in entries.json()["entries"]]
    assert actions[:2] == ["record_purged", "record_deleted"]
    # 履歴に、病名や薬の名前を残さない。
    assert "秘密" not in entries.text


def test_only_owner_can_use_trash(server: Server) -> None:
    """管理者でも、他人の記録を消したり、ごみ箱を見たり、元に戻したりできない（R-41、R-46）。"""
    owner = server.member("trash-owner")
    active, deleted = add(owner)["id"], add(owner)["id"]
    owner("delete", "/prescriptions/{id}", id=deleted)
    for other in (server.admin, server.member("intruder")):
        assert other("delete", "/prescriptions/{id}", id=active).status_code == 404
        assert deleted not in trashed(other)
        assert other("post", "/trash/{id}/restoration", id=deleted).status_code == 404
        assert other("delete", "/trash/{id}", id=deleted).status_code == 404
    anonymous = server.connect()
    assert anonymous("get", "/trash").status_code == 401
    assert anonymous("delete", "/prescriptions/{id}", id=active).status_code == 401
    assert anonymous("post", "/trash/{id}/restoration", id=deleted).status_code == 401
    assert anonymous("delete", "/trash/{id}", id=deleted).status_code == 401
    assert ids(owner) == [active] and trashed(owner) == [deleted]


def test_purge_needs_recent_verification(server: Server) -> None:
    """盗まれたセッションだけでは、記録を完全には消せない（S-10）。"""
    api = server.member("careful")
    target = add(api)["id"]
    old = "update sessions set verified_at = ? where user_id = ?"
    server.container.sql(old, ago(minutes=11), server.id_of("careful"))
    # ごみ箱に入れるだけなら、後から戻せるので求めない。
    assert api("delete", "/prescriptions/{id}", id=target).status_code == 204
    response = api("delete", "/trash/{id}", id=target)
    assert response.json()["error"]["code"] == "reauthentication_required"
    assert trashed(api) == [target]


def test_trash_is_emptied_after_30_days(start_container: Callable[..., Container]) -> None:
    """30 日を過ぎた記録だけが、自動で完全に消える。"""
    server = set_up(start_container("-e", "MEDOTEH_TLS=off"))
    api = server.admin
    early, late, active = add(api, hospital="消える病院")["id"], add(api)["id"], add(api)["id"]
    for target, days in ((early, 31), (late, 29)):
        api("delete", "/prescriptions/{id}", id=target)
        server.container.sql("update prescriptions set deleted_at = ? where id = ?", ago(days=days), target)
    docker("restart", server.container.id)
    server.container.wait_until_healthy()
    api = connect(f"http://{server.container.address(3000)}")
    log_in(api, "admin", "correct horse battery")
    assert trashed(api) == [late] and ids(api) == [active]
    assert api("get", "/choices").json()["hospitals"] == ["テスト病院"]
