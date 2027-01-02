"""確認用のデータ（`npm run preview`）のテスト。機能が変わっても、確かめたい状態が作れることを確かめる。"""

import base64
import json
import re
import subprocess
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

import pytest

import clock
from conftest import Container, Server, connect, docker, log_in
from contract import ROOT
from test_manual_stock import set_manual
from test_today import today

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES


def test_preview_data(start_container: Callable[..., Container]) -> None:
    """待たずに、残量のずれと、1 日おきの薬の休みの日と、やめた薬の残量と、まとめてやめる操作と、旅行先で近すぎる回と、QR の原文と、メールの通知と、共有と、共有からの知らせを確かめられる。使っている環境には入れない。"""
    folder = f"{ROOT / 'scripts/preview'}:/app/scripts/preview:ro"
    container = start_container("-e", "MEDOTEH_TLS=off", "-v", folder)
    command = ("exec", container.id, "node", "scripts/preview/data.ts")
    output = docker(*command)
    name, password = re.findall(r"^(?:ログイン名|パスワード): (\S+)$", output, re.MULTILINE)
    api = connect(f"http://{container.address(3000)}")
    assert log_in(api, name, password).status_code == 204

    def missed() -> dict[str, int]:
        """知らせに出る薬ごとの、押し忘れた回の数。鍵は、薬の名前の先頭の「確認A」など。"""
        return {one["medication"]["name"][:3]: len(one["stock"]["untaken"]) for one in today(api)["differences"]}

    before = missed()
    assert before.keys() == {"確認A", "確認B"} and before["確認A"] >= 6 and before["確認B"] == 1
    set_manual(api, True, 30)
    assert missed().keys() == {"確認A", "確認B", "確認C", "確認G"}

    records = api("get", "/prescriptions").json()["prescriptions"]
    [resting] = [one["medications"][0] for one in records if one["medications"][0]["name"].startswith("確認D")]
    api("put", "/medications/{id}/stock", {"amount": "50", "firstDoseAt": None}, id=resting["id"])
    changed = [one["medications"][0]["stock"] for one in api("get", "/prescriptions").json()["prescriptions"]]
    assert resting["stock"]["nextDoseAt"] in [one["nextDoseAt"] for one in changed if one["amount"] == "50"]

    # もうすぐ時刻が来て、1 回飲むと残りが 3 日分になる。
    [running] = [one["medications"][0] for one in records if one["medications"][0]["name"].startswith("確認I")]
    until = datetime.fromisoformat(running["stock"]["nextDoseAt"]) - clock.now()
    assert timedelta(minutes=10) < until <= timedelta(minutes=15)
    assert (running["stock"]["amount"], running["stock"]["daysLeft"]) == ("8", 4)

    [stopped] = [one["medications"][0] for one in records if one["medications"][0]["name"].startswith("確認E")]
    assert (stopped["stock"]["amount"], stopped["stock"]["nextDoseAt"]) == ("56", None)
    assert stopped["name"] not in [one["medication"]["name"] for one in today(api)["doses"]]
    assert api("put", "/medications/{id}/status", {"status": "taking"}, id=stopped["id"]).status_code == 204
    records = api("get", "/prescriptions").json()["prescriptions"]
    [resumed] = [one["medications"][0] for one in records if one["medications"][0]["id"] == stopped["id"]]
    assert resumed["stock"]["amount"] == "56" and resumed["stock"]["nextDoseAt"]
    assert missed()["確認E"] == 4

    [several] = [one for one in records if one["medications"][0]["name"].startswith("確認F")]

    def together() -> list[bool | None]:
        """「確認F」の薬ごとに、まとめてやめたか、1 つだけやめたか、やめていないか。"""
        medications = api("get", "/prescriptions/{id}", id=several["id"]).json()["medications"]
        return [one["stopped"] and one["stopped"]["together"] for one in medications]

    assert together() == [False, None, None]
    stop = {"status": "stopped", "reason": "recovered", "switchedTo": None}
    for body, expected in ((stop, [False, True, True]), ({"status": "taking"}, [False, None, None])):
        assert api("put", "/prescriptions/{id}/status", body, id=several["id"]).status_code == 204
        assert together() == expected

    def asked() -> set[str]:
        """飲むかを確かめる薬の、名前の先頭。"""
        return {one["medication"]["name"][:3] for one in today(api)["closeDoses"]}

    assert asked() == set()
    api("put", "/account/time-zone", {"name": "Asia/Bangkok", "auto": False})
    # 朝か夕の時刻のすぐ後に実行すると、その時刻に飲む「確認A」なども入る。
    assert asked() >= {"確認C", "確認G"} and today(api)["timesMoved"]
    [traveling] = [one["medications"][0] for one in records if one["medications"][0]["name"].startswith("確認G")]
    api("put", "/medications/{id}/time-zone", {"timeZone": "Asia/Tokyo"}, id=traveling["id"])
    assert "確認C" in asked() and "確認G" not in asked()

    [scanned] = [one for one in records if one["hasOriginal"]]
    assert scanned["medications"][0]["name"].startswith("確認H")
    sections = api("get", "/prescriptions/{id}/original", id=scanned["id"]).json()["sections"]
    assert {"患者の特記", None} <= {one["title"] for one in sections}
    # 2 人目の手帳は、押していない回と一緒に見えるが、押せない。2 人目への共有は、期限が切れている。
    [handbook] = api("get", "/handbooks").json()["handbooks"]
    doses = api("get", "/handbooks/{id}/today", id=handbook["id"]).json()["doses"]
    [dose] = [one for one in doses if one["medication"]["name"].startswith("確認J")]
    assert (dose["takable"], dose["medication"]["manageable"]) == (True, False)
    mailed, shared = api("get", "/handbooks/{id}/prescriptions", id=handbook["id"]).json()["prescriptions"]
    assert shared["note"] and shared["medications"][0]["stock"]["untaken"]
    # もうすぐ時刻が来る薬の知らせを、許可されていて、これから ON にできる。
    [stock] = [one["stock"] for one in mailed["medications"] if one["name"].startswith("確認K")]
    assert timedelta(minutes=10) < datetime.fromisoformat(stock["nextDoseAt"]) - clock.now() <= timedelta(minutes=15)
    assert (stock["amount"], stock["daysLeft"]) == ("8", 4)
    [mail] = handbook["mails"]
    assert (mail["allowed"], mail["named"], mail["enabled"]) == (True, True, False)
    assert [one["expired"] for one in api("get", "/shares").json()["shares"]] == [True]
    family = connect(f"http://{container.address(3000)}")
    assert log_in(family, handbook["loginName"], password).status_code == 204
    assert family("get", "/handbooks").json()["handbooks"] == []

    # どの記録にも、確かめる手順がある。
    assert all(one["note"] for one in records)

    with pytest.raises(subprocess.CalledProcessError):
        docker(*command)
    assert len(api("get", "/prescriptions").json()["prescriptions"]) == len(records)


def test_preview_codes(server: Server, image: str) -> None:
    """確認用の QR が、説明のとおりに読める。"""
    script = "import('/app/scripts/preview/codes.ts').then(({previewCodes})=>console.log(JSON.stringify(previewCodes(Date.now()))))"
    folder = f"{ROOT / 'scripts/preview'}:/app/scripts/preview:ro"
    run = ("run", "--rm", "-v", folder, image, "node", "-e", script)
    images = [
        [base64.b64encode(bytes(content)).decode() for content in one["contents"]] for one in json.loads(docker(*run))
    ]
    api = server.member("previewer")

    def read(codes: list[str]) -> list[dict[str, Any]]:
        """1 枚の画像に写った QR の中身を読む。"""
        return api("post", "/code-readings", {"codes": codes}).json()["records"]

    visit, several, family, unreadable = map(read, images[:4])
    assert [one["dosageForm"] for one in visit[0]["medications"]] == ["internal", "as_needed", "external"]
    assert visit[0]["warnings"] == [] and len(visit) == 1
    assert [one["kind"] for one in several] == ["visit", "visit", "self_purchase"]
    assert family[0]["patient"]["name"] != visit[0]["patient"]["name"]
    assert set(unreadable[0]["warnings"]) == {"bad_value", "missing_form", "missing_unit", "kept_in_original"}
    # 分かれた QR は、1 枚では記録にならず、揃うと 1 件になる。
    *parts, whole, usages, early, twice = images[4:]
    assert [read(part) for part in parts] == [[], [], []]
    [divided] = read(parts[2] + parts[0] + parts[1])
    assert len(divided["medications"]) == 4 and all(one["days"] == 14 for one in divided["medications"])
    assert read(whole) == [divided]
    # 候補の出る薬、量だけが空欄の薬、頓服、候補の出ない薬が揃っている。
    suggestions = [one["suggestedDosage"] for one in read(usages)[0]["medications"]]
    as_needed, other_days, no_timing = suggestions[3:6]
    amounts = [[dose["amount"] for dose in one["doses"]] for one in suggestions[:3] + suggestions[6:]]
    assert amounts == [["1", "1", "1"], ["1", "2"], [None, None, None], ["1", "1"], ["1", "1", "1"]]
    assert (as_needed["situations"], as_needed["dailyLimit"], other_days, no_timing) == (["pain"], 3, None, None)
    # 調剤日の行より前にある薬は一覧に出ず、そのことを知らせる。
    [partial] = read(early)
    assert [one["name"] for one in partial["medications"]] == ["見本錠Ｂ"]
    assert partial["warnings"] == ["kept_in_original"]
    # 2 つ目の用法は一覧に出ず、そのことを知らせる。
    [first_only] = read(twice)
    assert [(one["usage"], one["days"]) for one in first_only["medications"]] == [("【分１ 朝食後服用】", 7)]
    assert first_only["warnings"] == ["kept_in_original"]
