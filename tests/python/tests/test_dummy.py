"""ダミーバックエンドの応答が、本物と同じ OpenAPI の定義に合うことを確かめる。"""

from fastapi.testclient import TestClient

from authenticator import Passkey
from contract import Api
from data import as_needed, code_record, dose, medication, own_unit, prescription, scheduled, self_purchase
from dummy_backend.main import PASSWORD, SETUP_CODE, TOTP_CODE, app


def test_dummy_matches_contract() -> None:
    """すべての操作の応答が定義に合う。検証は `Api` が毎回行う。"""
    client = TestClient(app)
    api = Api(client)
    client.post("/__test__/reset")
    api("get", "/health")
    client.patch("/__test__/state", json={"health": "error", "session": "setup"})
    assert api("get", "/health").status_code == 503

    api("get", "/session")
    account = {"loginName": "owner", "password": PASSWORD}
    assert api("post", "/setup", {**account, "code": "wrong"}).status_code == 403
    api("post", "/setup", {**account, "code": SETUP_CODE})
    api("delete", "/session")
    assert api("post", "/session", {**account, "password": "wrong"}).status_code == 403
    api("post", "/session", account)
    api("get", "/session")
    api("delete", "/session/notice")

    passkey = Passkey(origin="http://localhost:3100", domain="localhost")
    signed = passkey.sign(api("post", "/session/passkey/options").json())
    assert api("post", "/session/passkey", signed).status_code == 403
    api("post", "/account/passkeys", passkey.register(api("post", "/account/passkeys/options").json()))
    assert api("get", "/session").json()["user"]["passkeyDomains"] == ["localhost"]
    api("post", "/session/passkey", signed)
    api("put", "/session/verification", {"passkey": passkey.sign(api("post", "/session/verification/options").json())})
    [saved] = api("get", "/account/passkeys").json()["passkeys"]
    api("put", "/account/passkeys/{id}", {"name": "電話"}, id=saved["id"])
    assert api("get", "/account/passkeys").json()["passkeys"] == [{**saved, "name": "電話"}]
    api("delete", "/account/passkeys/{id}", id=saved["id"])
    api("put", "/account/password", {"currentPassword": PASSWORD, "newPassword": PASSWORD})

    api("put", "/account/display", {"theme": "hidamari", "appearance": "dark", "accountLayout": "single"})
    api("put", "/account/today", {"order": "time"})
    api("put", "/account/locale", {"locale": "ja"})
    api("put", "/account/time-zone", {"name": "Europe/Paris", "auto": True})
    api("put", "/account/holder", {"name": "見本 太郎"})
    assert api("get", "/session").json()["user"]["holder"] == {"name": "見本 太郎"}
    api("put", "/account/close-doses", {"confirm": False})
    assert api("get", "/session").json()["user"]["closeDoses"] == {"confirm": False}
    api("get", "/session")
    assert api("post", "/account/ai/check", {"relayed": None}).status_code == 404
    api("put", "/account/ai", {"enabled": True})
    connection = {"service": "ollama", "baseUrl": "http://ai.test", "model": "sample", "timeoutSeconds": 60}
    connection |= {"organization": None, "project": None, "apiKey": None}
    api("put", "/account/ai/connection", connection)
    asked = {key: value for key, value in connection.items() if key != "model"}
    for access in ("server", "browser"):
        client.patch("/__test__/state", json={"ai": {**api("get", "/account/ai").json(), "access": access}})
        api("post", "/account/ai/check", {"relayed": None})
        api("post", "/account/ai/models", {**asked, "reply": None})
    api("delete", "/account/ai/connection")
    assert api("post", "/account/notifications/test").status_code == 404
    notified = {"enabled": True, "address": "me@mail.test", "doses": True, "lowStock": True}
    api("put", "/account/notifications", {**notified, "lowStockDays": 5, "hideNames": True})
    smtp = {"host": "mail.test", "port": 465, "security": "tls", "userName": "me", "sender": "me@mail.test"}
    api("put", "/account/notifications/smtp", {**smtp, "password": "sample"})
    assert api("post", "/account/notifications/test").json()["lastResult"]["failure"] is None
    api("delete", "/account/notifications/smtp")
    assert api("get", "/account/notifications").json()["smtp"] is None
    settings = api("get", "/timings").json()["settings"]
    moved = {**settings, "times": {**settings["times"], "noon": "12:30"}}
    api("put", "/account/timings", moved)
    assert api("get", "/timings").json()["settings"] == moved
    rest = {"name": "休憩", "icon": "mug", "time": "15:00"}
    timing = api("post", "/timings", rest).json()
    assert api("post", "/timings", rest).status_code == 409
    api("put", "/timings/{id}", {**rest, "time": "15:30"}, id=timing["id"])
    assert api("get", "/timings").json()["own"] == [{**timing, "time": "15:30"}]
    own_time = scheduled(dose("morning"), dose(None, timing=timing["id"]))
    medicines = [
        medication(dosage=own_time, totalOverride="7"),
        medication(dosageForm="as_needed", dosage=as_needed(), totalOverride="7"),
    ]
    api("post", "/prescriptions", prescription(medications=medicines))
    assert api("delete", "/timings/{id}", id=timing["id"]).status_code == 409
    assert api("post", "/code-readings", {"codes": ["AAAA"]}).status_code == 400
    client.patch("/__test__/state", json={"code_records": [code_record()]})
    api("post", "/code-readings", {"codes": ["AAAA"]})
    asked = {"codes": ["AAAA"], "record": 0, "medication": 0, "relayed": None}
    assert api("post", "/ai-suggestions", asked).status_code == 404
    settings = {**api("get", "/account/ai").json(), "enabled": True, "access": "server"}
    client.patch("/__test__/state", json={"ai": settings, "ai_answers": [{"dosage": as_needed()}]})
    assert api("post", "/ai-suggestions", asked).json()["dosage"] == as_needed()
    client.patch("/__test__/state", json={"ai": {**settings, "access": "browser"}})
    assert api("post", "/ai-suggestions", asked).json()["relay"]
    imported = {"codes": ["AAAA"], "record": 0, "prescription": prescription()}
    saved = api("post", "/code-imports", imported)
    assert saved.status_code == 201
    assert api("get", "/prescriptions/{id}/original", id=saved.json()["id"]).status_code == 200
    assert api("post", "/code-imports", imported).status_code == 409
    preset = {"name": "朝と休憩", "icon": "bag", "dosage": own_time}
    saved = api("post", "/dosage-presets", preset).json()
    assert api("post", "/dosage-presets", preset).status_code == 409
    api("put", "/dosage-presets/{id}", {**preset, "dosage": as_needed()}, id=saved["id"])
    assert api("get", "/dosage-presets").json()["presets"] == [{**saved, "dosage": as_needed()}]
    api("delete", "/dosage-presets/{id}", id=saved["id"])
    today = api("get", "/today").json()
    assert (len(today["doses"]), len(today["unscheduled"])) == (2, 1)
    as_needed_id = today["unscheduled"][0]["medication"]["id"]
    api("post", "/medications/{id}/doses", {"amount": "1.5"}, id=as_needed_id)
    [item] = api("get", "/today").json()["unscheduled"]
    assert (item["stock"]["amount"], len(item["intake"]["taken"])) == ("5.5", 1)
    api("delete", "/doses/{id}", id=item["intake"]["taken"][0]["id"])
    assert api("delete", "/doses/{id}", id=99).status_code == 404
    assert api("get", "/today").json() == today
    first = today["doses"][0]
    pressed = {"doses": [{"medicationId": first["medication"]["id"], "key": first["key"], "at": first["at"]}]}
    assert api("post", "/doses", pressed).status_code == 409
    api("put", "/account/stock", {"manual": True, "overdueMinutes": 30})
    api("post", "/doses", pressed)
    taken = api("get", "/today").json()["doses"][0]["taken"]
    api("delete", "/doses/{id}", id=taken["id"])
    assert api("get", "/today").json()["doses"][0]["takable"]
    missed = {"medicationId": first["medication"]["id"], "doses": [{"at": first["at"], "amount": "1"}]}
    client.post("/__test__/untaken", json=missed)
    [difference] = api("get", "/today").json()["differences"]
    assert (difference["stock"]["amount"], difference["stock"]["manualAmount"]) == ("6", "7")
    answers = {"answer": "skipped", "doses": [difference["stock"]["untaken"][0]["id"]]}
    api("put", "/medications/{id}/doses", answers, id=first["medication"]["id"])
    assert api("put", "/medications/{id}/doses", answers, id=first["medication"]["id"]).status_code == 409
    after = api("get", "/today").json()
    assert after["differences"] == []
    api("delete", "/doses/{id}", id=after["doses"][0]["skipped"]["id"])
    assert api("get", "/today").json()["differences"] == [difference]
    held = {"at": first["at"], "previousAt": "2026-03-31T20:00:00Z", "amount": "1"}
    client.post("/__test__/waiting", json={"medicationId": first["medication"]["id"], "doses": [held]})
    [question] = api("get", "/today").json()["closeDoses"]
    waiting = question["stock"]["waiting"][0]["id"]
    api("put", "/doses/{id}", {"answer": "skip"}, id=waiting)
    after = api("get", "/today").json()
    assert (after["closeDoses"], after["doses"][0]["skipped"] is None) == ([], False)
    api("delete", "/doses/{id}", id=after["doses"][0]["skipped"]["id"])
    api("put", "/doses/{id}", {"answer": "take"}, id=waiting)
    assert api("put", "/doses/{id}", {"answer": "take"}, id=waiting).status_code == 404
    client.patch("/__test__/state", json={"prescriptions": []})
    api("delete", "/timings/{id}", id=timing["id"])

    api("put", "/session/verification", {"password": PASSWORD})
    api("post", "/account/totp")
    api("put", "/account/totp", {"code": TOTP_CODE})
    assert api("post", "/session", account).status_code == 403
    api("post", "/account/backup-codes")
    api("post", "/account/recovery-code")
    api("delete", "/account/totp")
    api("get", "/account/devices")
    api("delete", "/account/devices/{id}", id=2)
    api("delete", "/account/devices")
    api("get", "/account/history")
    api("get", "/server-status")
    for item in api("get", "/licenses").json()["licenses"]:
        api("get", "/licenses/{id}", id=item["id"])
    assert api("get", "/licenses/{id}", id=99).status_code == 404

    member = {"loginName": "member", "password": PASSWORD}
    api("post", "/users", member)
    assert api("post", "/users", member).status_code == 409
    api("patch", "/users/{id}", {"disabled": True}, id=2)
    api("delete", "/users/{id}", id=2)
    api("get", "/users")

    api("get", "/choices")
    spoon = {"name": "さじ", "icon": "spoon"}
    added = api("post", "/units", spoon).json()
    assert api("post", "/units", spoon).status_code == 409
    assert api("get", "/units").json()["units"][-1] == added
    api("put", "/units/{id}", {**spoon, "icon": "cup"}, id=added["id"])
    kept = api("post", "/prescriptions", prescription(medications=[medication(unit=own_unit("さじ"))])).json()
    assert kept["medications"][0]["unit"]["icon"] == "cup"
    assert api("delete", "/units/{id}", id=added["id"]).status_code == 409
    unused = api("post", "/units", {**spoon, "name": "吸入"}).json()
    api("delete", "/units/{id}", id=unused["id"])
    record = api("post", "/prescriptions", prescription()).json()
    otc = medication(kind="otc", shop="テストドラッグ", purchasedOn="2026-04-03", paidYen=980)
    bought = api("post", "/prescriptions", self_purchase(otc)).json()
    assert bought["recordedOn"] == "2026-04-03" and bought["payments"]["totalYen"] == 980
    api("get", "/prescriptions")
    api("get", "/prescriptions/{id}", id=record["id"])
    assert api("get", "/prescriptions/{id}/original", id=record["id"]).status_code == 404
    assert api("get", "/prescriptions/{id}", id=99).status_code == 404
    item = record["medications"][0]["id"]
    api("put", "/medications/{id}/acquisition", {"acquired": False}, id=item)
    counted = {"amount": "10", "firstDoseAt": "2026-04-01T22:00:00Z"}
    api("put", "/medications/{id}/stock", counted, id=item)
    assert api("put", "/medications/{id}/stock", counted, id=999).status_code == 404
    assert api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"][0]["stock"]["amount"] == "10"
    stop = {"status": "stopped", "reason": "switched", "switchedTo": bought["id"]}
    api("put", "/medications/{id}/status", stop, id=item)
    stopped = api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"][0]["stopped"]
    assert (stopped["reason"], stopped["switchedTo"]["id"]) == ("switched", bought["id"])
    assert item not in [one["medication"]["id"] for one in api("get", "/today").json()["unscheduled"]]
    api("put", "/medications/{id}/status", {"status": "taking"}, id=item)
    assert api("put", "/medications/{id}/status", {"status": "taking"}, id=999).status_code == 404
    api("put", "/medications/{id}/time-zone", {"timeZone": "Asia/Tokyo"}, id=item)
    assert api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"][0]["fixedTimeZone"] == "Asia/Tokyo"
    assert api("put", "/medications/{id}/time-zone", {"timeZone": None}, id=999).status_code == 404
    api("put", "/prescriptions/{id}/status", stop, id=record["id"])
    assert api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"][0]["stopped"]["together"]
    api("put", "/prescriptions/{id}/status", {"status": "taking"}, id=record["id"])
    assert api("get", "/prescriptions/{id}", id=record["id"]).json()["medications"][0]["stopped"] is None
    assert api("put", "/prescriptions/{id}/status", stop, id=99).status_code == 404
    same = api("post", "/prescriptions", prescription(medications=[medication(totalOverride="7")])).json()
    assert [one["id"] for one in api("get", "/prescriptions/{id}/overlaps", id=same["id"]).json()["medications"]] == [
        item
    ]
    assert api("get", "/prescriptions/{id}/overlaps", id=99).status_code == 404
    api("put", "/account/stock", {"manual": False, "overdueMinutes": 120})
    api("put", "/prescriptions/{id}", prescription(medications=[medication(id=1), medication()]), id=record["id"])
    for _ in range(2):
        api("delete", "/prescriptions/{id}", id=record["id"])
        assert len(api("get", "/trash").json()["records"]) == 1
        api("post", "/trash/{id}/restoration", id=record["id"])
    api("delete", "/prescriptions/{id}", id=record["id"])
    client.patch("/__test__/state", json={"verified": False})
    assert api("delete", "/trash/{id}", id=record["id"]).status_code == 403
    client.patch("/__test__/state", json={"verified": True})
    api("delete", "/trash/{id}", id=record["id"])
    assert api("get", "/trash").json() == {"records": []}
    given = {"loginName": "family", "whole": True, "prescriptionIds": [], "conditionIds": [], "institutionIds": []}
    given |= {"fromDay": None, "toDay": None, "expiresOn": None, "deletable": False, "mail": "none"}
    hidden = dict.fromkeys(("conditions", "payments", "schedule", "stock", "note"), "none")
    given["permissions"] = {"content": "view", **hidden}
    api("post", "/shares", given)
    assert api("post", "/shares", {**given, "loginName": "unknown"}).status_code == 404
    [grant] = api("get", "/shares").json()["shares"]
    api("put", "/shares/{id}", {key: value for key, value in given.items() if key != "loginName"}, id=grant["id"])
    api("delete", "/shares/{id}", id=grant["id"])
    assert api("get", "/shares").json()["shares"] == []
    api("post", "/prescriptions", prescription(medications=[medication(dosage=scheduled(), totalOverride="7")]))
    handbook = {
        "id": 7,
        "loginName": "mother",
        "name": None,
        "timeZone": "Asia/Tokyo",
        "newRecord": {"edit": ["content"], "manage": False},
        "mails": [
            {"id": id, "sharedAt": "2026-04-01T00:00:00Z", "allowed": id == 1, "named": False, "enabled": False}
            for id in (1, 2)
        ],
    }
    client.post("/__test__/handbook", json={"handbook": handbook, "items": ["schedule"], "edit": ["content"]})
    [shared] = api("get", "/handbooks/{id}/prescriptions", id=7).json()["prescriptions"][:1]
    assert [
        api("put", "/handbooks/{id}/mail", {"share": id, "enabled": True}, id=7).status_code for id in (1, 2, 3)
    ] == [204, 403, 404]
    stop = {"id": 1, "name": "mother", "stoppedAt": "2026-04-01T00:00:00Z"}
    client.patch("/__test__/state", json={"mail_stops": [stop]})
    listed = api("get", "/handbooks").json()
    assert [one["enabled"] for one in listed["handbooks"][0]["mails"]] == [True, False]
    assert listed["mailStops"] == [stop]
    api("delete", "/mail-stops/{id}", id=1)
    assert api("get", "/handbooks").json()["mailStops"] == []
    assert "note" not in api("get", "/prescriptions/{id}", id=shared["id"]).json()
    assert len(api("get", "/handbooks/{id}/today", id=7).json()["doses"]) == 2
    assert api("get", "/prescriptions").json() == {"prescriptions": []}
    assert api("get", "/handbooks/{id}/choices", id=7).json()["conditions"] == []
    assert api("get", "/handbooks/{id}/timings", id=7).status_code == 200
    body = prescription(medications=[medication(acquired=False, tracking=None)])
    # 省略した項目は、直した後も残る。
    for name in ("conditions", "hospitalPaidYen", "pharmacyPaidYen", "note"):
        del body[name]
    added = api("post", "/handbooks/{id}/prescriptions", body, id=7).json()
    body["medications"][0]["id"] = added["medications"][0]["id"]
    assert api("put", "/prescriptions/{id}", body, id=added["id"]).json() == added
    api("put", "/handbooks/{id}", {"name": "母"}, id=7)
    assert api("get", "/handbooks").json()["handbooks"][0]["name"] == "母"
    api("delete", "/handbooks/{id}", id=7)
    assert api("get", "/handbooks/{id}/today", id=7).status_code == 404
    client.post("/__test__/reset")
