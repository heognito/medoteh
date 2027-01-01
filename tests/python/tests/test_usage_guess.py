"""用法の文から作る候補のテスト（R-27）。規則は docs/architecture/usage-guess.md にある。"""

from typing import Any

import pytest

from conftest import Server
from contract import Api
from jahis import VERSION, encode

INTERNAL, DROPS, AS_NEEDED, INJECTION, EXTERNAL, DECOCTION, HOT_WATER = "1", "2", "3", "4", "5", "6", "7"

type Case = tuple[str, str, str]
"""用法、用量、単位。用法の `|` の後ろは、用法の補足（レコード 311）にする。"""


@pytest.fixture(scope="module")
def api(server: Server) -> Api:
    """QR を読む利用者。"""
    return server.member("guesser")


def guess(api: Api, *cases: Case, form: str = INTERNAL) -> list[dict[str, Any] | None]:
    """用法ごとの候補を返す。1 つの QR にまとめて読ませる。"""
    drugs = [
        line
        for number, (usage, dose, unit) in enumerate(cases, 1)
        for text, *notes in [usage.split("|")]
        for line in (
            f"201,{number},薬,{dose},{unit},1",
            f"301,{number},{text},7,日分,{form},1",
            *(f"311,{number},{note},1" for note in notes),
        )
    ]
    response = api("post", "/code-readings", {"codes": [encode([VERSION, "5,20260401,1", *drugs])]})
    assert response.status_code == 200
    [record] = response.json()["records"]
    return [one["suggestedDosage"] for one in record["medications"]]


def brief(dosage: dict[str, Any] | None) -> str | None:
    """決まった時に飲む用法を、比べやすい短い文字にする。例: `after_meal morning=1 evening=2`"""
    if dosage is None:
        return None
    assert (dosage["kind"], dosage["dayRule"], dosage["weekdays"]) == ("scheduled", "daily", [])
    return " ".join([str(dosage["mealRelation"]), *(f"{one['slot']}={one['amount']}" for one in dosage["doses"])])


def test_scheduled(api: Api) -> None:
    """飲む時点と量を読む。書かれていない量は、1 日量を割って決める。"""
    every_meal = "after_meal morning=1 noon=1 evening=1"
    expected: dict[Case, str] = {
        ("【分３ 毎食後服用】", "3", "錠"): every_meal,
        ("毎食後服用", "3", "錠"): every_meal,
        ("1日3回 朝昼夕食後に服用してください。", "3", "錠"): every_meal,
        ("１回１錠 １日３回 毎食後", "3", "錠"): every_meal,
        ("分3 毎食後 1Tずつ 一包化", "3", "Ｔ"): every_meal,
        ("分２ 朝夕食後", "1", "錠"): "after_meal morning=0.5 evening=0.5",
        ("分２ 夕食後・朝食後", "2", "包"): "after_meal morning=1 evening=1",
        ("分１ 就寝前", "2", "錠"): "None bedtime=2",
        ("分１ 起床時", "1", "錠"): "None wake=1",
        ("分１ 朝", "1", "錠"): "None morning=1",
        ("分３ 毎食間", "7.5", "ｇ"): "between_meals morning=2.5 noon=2.5 evening=2.5",
        ("分３ 毎食直前", "3", "錠"): "just_before_meal morning=1 noon=1 evening=1",
        ("分４ 毎食後と寝る前", "4", "錠"): f"{every_meal} bedtime=1",
        ("分２ 朝夕食後 朝1錠、夕2錠", "3", "錠"): "after_meal morning=1 evening=2",
        ("朝食前1.5錠 夕食前0.5錠", "2", "錠"): "before_meal morning=1.5 evening=0.5",
        ("分３ 毎食後 朝：３Ｃ、昼：２Ｃ、夕：１Ｃ", "6", "Ｃ"): "after_meal morning=3 noon=2 evening=1",
        ("１日２回朝・夕食後にお飲み下さい", "2", "錠"): "after_meal morning=1 evening=1",
        ("１日３回　朝・昼・夕食後にお飲み下さい", "3", "錠"): every_meal,
        # 薬の名前の注記は、別の項目でも、同じ項目の後ろでも飛ばす。
        ("１日２回朝・夕食後にお飲み下さい|変更前：見本錠２００　２００ｍｇ(2錠)", "2", "錠"): (
            "after_meal morning=1 evening=1"
        ),
        ("１日２回朝・夕食後にお飲み下さい 一般：見本塩酸塩錠 ６０ｍｇ", "2", "錠"): "after_meal morning=1 evening=1",
        ("１日２回朝・夕食後にお飲み下さい|変更前：見本錠「日医工」|朝1錠、夕2錠", "3", "錠"): (
            "after_meal morning=1 evening=2"
        ),
        # 割り切れない量と、用量が書かれていないものは、量を空欄にする。
        ("分３ 毎食後", "4", "錠"): "after_meal morning=None noon=None evening=None",
        ("分３ 毎食後", "1", "ｇ"): "after_meal morning=None noon=None evening=None",
        ("分２ 朝夕食後", "", "錠"): "after_meal morning=None evening=None",
    }
    assert dict(zip(expected, map(brief, guess(api, *expected)))) == expected
    # 浸煎と湯も、内服と同じに読む。
    for form in (DECOCTION, HOT_WATER):
        assert brief(*guess(api, ("分３ 毎食後", "3", "包"), form=form)) == every_meal


def test_as_needed(api: Api) -> None:
    """頓服の場面と、書かれた上限を読む。用量を 1 回の量とする。"""

    def expect(situations: list[str], limit: int | None = None, interval: int | None = None) -> dict[str, Any]:
        """1 回 1 錠の頓服。"""
        conditions = {"situations": situations, "otherSituation": None, "dailyLimit": limit, "intervalHours": interval}
        return {"kind": "as_needed", "amount": "1", **conditions}

    expected: dict[Case, dict[str, Any]] = {
        ("【疼痛時】", "1", "錠"): expect(["pain"]),
        ("【痛いとき】", "1", "錠"): expect(["pain"]),
        ("頓服 発熱・疼痛時", "1", "錠"): expect(["pain", "fever"]),
        ("不眠時 1回1錠", "1", "錠"): expect(["insomnia"]),
        ("嘔気時 1日3回まで 6時間以上あけて服用", "1", "錠"): expect(["nausea"], 3, 6),
    }
    assert dict(zip(expected, guess(api, *expected, form=AS_NEEDED))) == expected


def test_unclear_usages(api: Api) -> None:
    """少しでも迷う文には、候補を出さない。"""
    unclear = [
        "",
        "分３",
        "医師の指示通り",
        # 飲む日や間隔が違うもの。
        "隔日 分１ 朝食後",
        "分１ 朝食後 月水金",
        "毎週月曜日 起床時",
        "8時間ごと",
        "分１ 朝食後 3日目から2錠",
        "分１ 朝食後（夕食後でも可）",
        "朝食後（夕食後）",
        # 回数と時点の数が合わないものと、同じ時点が重なるもの。
        "分３ 朝夕食後",
        "分２ 1日3回 毎食後",
        "分４ 毎食後 朝食後",
        # 食事との関係が 1 つに決まらないもの。
        "分２ 朝食前 夕食後",
        "分２ 朝食後、夕",
        "分３ 食前または食間",
        "分３ 毎食後30分",
        "分２ 朝夕食前後",
        # 飲まない時点と、否定。
        "分２ 朝夕食後 昼は服用しない",
        "朝食後に服用しないこと",
        # 量が 1 日量（3 錠）や時点と合わないもの。
        "分２ 朝夕食後 朝1錠、夕1錠",
        "分２ 朝夕食後 朝1錠、昼2錠",
        "分２ 朝夕食後 朝3錠",
        "分３ 毎食後 1回2錠",
        "分３ 毎食後 1回1～2錠",
        "分２ 朝夕食後 朝1/2錠、夕2錠",
        "分３ 朝1錠 昼0錠 夕2錠",
        "分２ 朝夕食後 朝1mg、夕2mg",
        "分２ 朝夕食後 朝1錠半、夕2錠",
        # 薬の名前の注記に見えても、飲み方が書かれているもの。
        "分３ 毎食後|一般：見本錠 隔日",
        "分３ 毎食後 変更前：見本錠 1回2錠",
        "分３ 毎食後|一般：見本錠|隔日",
        "分３ 毎食後|一般的な飲み方",
        # 内服なのに、頓服の書き方のもの。
        "分３ 毎食後 疼痛時",
        "疼痛時",
    ]
    assert dict(zip(unclear, guess(api, *((usage, "3", "錠") for usage in unclear)))) == dict.fromkeys(unclear)
    # 用量や単位が分からなければ、書かれた量を確かめられない。
    amounts = "分２ 朝夕食後 朝1錠、夕2錠"
    assert guess(api, (amounts, "", "錠"), (amounts, "3", ""), (amounts, "3", ".*")) == [None] * 3

    unclear = [
        "頓服",
        "疼痛",
        "疼痛時 発熱",
        "腰痛時",
        "疼痛時 毎食後",
        "疼痛時 1回1～2錠",
        "疼痛時 1回2錠",
        "疼痛時 1日3回",
        "疼痛時 1日0回まで",
        "疼痛時 1日2回まで 1日3回まで",
        "疼痛時 4～6時間以上あけて",
        "38度以上の発熱時",
    ]
    results = guess(api, *((usage, "1", "錠") for usage in unclear), form=AS_NEEDED)
    assert dict(zip(unclear, results)) == dict.fromkeys(unclear)
    for form in (DROPS, INJECTION, EXTERNAL, "9", "10"):
        assert guess(api, ("分３ 毎食後", "3", "錠"), form=form) == [None]


def test_long_usage(api: Api) -> None:
    """とても長い文でも、候補を作る処理で時間を取られない。"""
    for part in ("朝", "分3 ", "  ", "1回1錠", "毎食後", "一般：", "一般：「", "一般：「」"):
        assert guess(api, (part * (15_000 // len(part.encode("cp932"))) + "?", "3", "錠")) == [None]
