"""お薬手帳の QR の読み取りのテスト（R-20 から R-25）。"""

import base64
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from itertools import permutations
from typing import Any

import httpx
import pytest

from conftest import Container, Server, ago, docker, set_up
from contract import Api
from data import medication, prescription
from jahis import HOSPITAL, PATIENT, PHARMACY, SEVERAL_DOCTORS, TWO_DATES, VERSION, encode, simple


@pytest.fixture(scope="module")
def api(server: Server) -> Api:
    """読み取りだけを試す利用者。"""
    return server.member("reader")


def read(api: Api, *codes: str) -> httpx.Response:
    """QR の中身を読む。"""
    return api("post", "/code-readings", {"codes": list(codes)})


def records(api: Api, *codes: str) -> list[dict[str, Any]]:
    """読み取った記録を返す。"""
    response = read(api, *codes)
    assert response.status_code == 200
    return response.json()["records"]


def test_several_doctors(api: Api) -> None:
    """診療科の違う 7 つの薬を、剤形ごとの意味に従って読む。"""
    [record] = records(api, encode(SEVERAL_DOCTORS))
    assert record["patient"] == {"name": "見本 太郎", "isHolder": None} and record["kind"] == "visit"
    assert (record["visitedOn"], record["dispensedOn"]) == (None, "2026-04-15")
    assert (record["hospital"], record["pharmacy"]) == ("医療法人 見本病院", "株式会社 見本薬局 駅前店")
    assert record["warnings"] == []

    capsule, tablet, powder, gargle, injection, needle, ointment = record["medications"]
    # 時点ごとに書かれた量を使う（R-27）。
    amounts = [(one["slot"], one["amount"]) for one in capsule.pop("suggestedDosage")["doses"]]
    assert amounts == [("morning", "2"), ("noon", "1"), ("evening", "1")]
    assert capsule == {
        "kind": "prescription",
        "name": "ミホンカプセル10mg",
        "dosageForm": "internal",
        "doseAmount": "4",
        "unit": {"code": "capsule", "name": None, "icon": "capsule"},
        "usage": "【分３ 毎食後服用】 一包化 朝：２Ｃ、昼：１Ｃ、夕：１Ｃ",
        "days": 14,
        "takenFrom": None,
        "takenUntil": None,
    }
    # 補足は、直前の薬だけのものになる。
    assert tablet["usage"].endswith("朝：２錠、昼：２錠、夕：３錠") and "２Ｃ" not in tablet["usage"]
    assert (powder["name"], powder["doseAmount"], powder["unit"]["code"]) == (
        "(局)ミホン末「テスト」",
        "2.5",
        "gram",
    )
    # 外用などの「1」は日数ではない。
    assert (gargle["dosageForm"], gargle["days"], gargle["unit"]["code"]) == ("external", None, "milliliter")
    assert all(one["suggestedDosage"] is None for one in (gargle, injection, needle, ointment))
    assert (injection["dosageForm"], injection["unit"]["name"]) == ("injection", "筒")
    assert (needle["dosageForm"], needle["usage"]) == ("material", "")

    remarks = [(one["kind"], one["text"]) for one in record["remarks"]]
    assert remarks == [
        ("doctor", "見本 次郎（内科）"),
        ("doctor", "見本 四郎（皮膚科）"),
        ("pharmacist", "見本 三郎"),
        ("leftover", "ミホンカプセルが8個残っています"),
        ("remark", "わからないことは薬局に聞いてください。"),
    ]
    assert record["remarks"][1]["medications"] == [ointment["name"]]


def test_several_dates_and_otc(api: Api) -> None:
    """調剤日ごとに分け、市販薬は自己購入の記録にする。どの日の項目も、ほかの日に混ざらない。"""
    new, old, otc = records(api, encode(TWO_DATES))
    assert (new["dispensedOn"], old["dispensedOn"]) == ("2026-04-15", "2026-04-08")
    [painkiller] = new["medications"]
    assert (painkiller["dosageForm"], painkiller["days"]) == ("as_needed", 5)
    assert new["remarks"] == []
    assert [(one["kind"], one["medications"]) for one in old["remarks"]] == [
        ("caution", ["ミホンCR錠15mg"]),
        ("caution", ["ミホンCR錠15mg"]),
        ("patient_note", []),
    ]
    assert otc["kind"] == "self_purchase" and otc["dispensedOn"] is None
    assert [(one["kind"], one["name"], one["takenFrom"], one["takenUntil"]) for one in otc["medications"]] == [
        ("otc", "ミホン鎮痛薬", "2026-04-01", "2026-04-03"),
        ("otc", "見本かぜ薬", None, None),
    ]
    # アレルギー歴などは画面に出さないので、原文にだけ残ることを知らせる。
    assert all(one["warnings"] == ["kept_in_original"] for one in (new, old, otc))


def test_dispensed_by_hospital(api: Api) -> None:
    """病院が渡した薬では、病院の名前と処方した日になる（例 5）。用法がなくても読める（例 6）。"""
    drug = ["201,1,ﾃｽﾄ錠,4,錠,1,,1,,,", "301,1,,5,日分,1,1,,1"]
    hospital = "11,医療法人 見本病院,13,1,1234567,,,,1"
    [record] = records(api, encode([VERSION, PATIENT, "5,20260401,1", hospital, *drug]))
    assert (record["visitedOn"], record["dispensedOn"]) == ("2026-04-01", None)
    assert (record["hospital"], record["pharmacy"]) == ("医療法人 見本病院", None)
    assert record["medications"][0]["usage"] == ""
    # 薬を渡さず、情報だけを提供したデータ（例 8）。
    [information] = records(api, encode([VERSION, "5,20260401,1", hospital, "411,粉砕して投与する。,31,1"]))
    assert information["medications"] == [] and information["patient"] is None
    assert information["remarks"] == [{"kind": "information", "medications": [], "text": "粉砕して投与する。"}]


def test_unreadable_values_are_left_empty(api: Api) -> None:
    """読めない値は推測せず、空にして警告を付ける。"""
    lines = [
        "JAHISTC09,1",
        "5,20260230,1",
        PHARMACY,
        HOSPITAL,
        "201,1,量が文字の薬,abc,錠,1,,1",
        "301,1,毎食後,0,日分,1,1,,1",
        "201,2,用法のない薬,1.50000,,1,,1",
        "201,3,小数の薬,.5,ｇ,1,,1",
        "301,3,朝,007,日分,1,1,,1",
        "999,知らないレコード",
    ]
    [record] = records(api, encode(lines))
    assert record["dispensedOn"] is None
    first, second, third = record["medications"]
    assert (first["doseAmount"], first["days"]) == (None, None)
    assert (second["doseAmount"], second["unit"], second["dosageForm"], second["days"]) == (
        "1.5",
        None,
        "internal",
        None,
    )
    assert (third["doseAmount"], third["unit"]["code"], third["days"]) == ("0.5", "gram", 7)
    expected = {"other_version", "bad_value", "missing_form", "missing_unit", "kept_in_original"}
    assert set(record["warnings"]) == expected
    # Shift_JIS にない並びのバイトは、文字に直せない。
    broken = base64.b64decode(encode(simple("@"))).replace(b"@", b"\xfd\xff")
    [record] = records(api, base64.b64encode(broken).decode())
    assert record["warnings"] == ["unreadable_text"]


@pytest.mark.parametrize("name", ["constructor", "__proto__"])
def test_names_of_object_prototype_are_plain_text(server: Server, name: str) -> None:
    """単位と性別が、JavaScript のすべてのオブジェクトにある名前と同じでも、書かれたままの文字として読む。"""
    api = server.member(f"prototype-{name.strip('_')}")
    code = encode(
        [
            VERSION,
            f"1,見本 太郎,{name}",
            "5,20260401,1",
            f"201,1,a,1,{name}",
            f"301,1,1回1{name} 1日1回 朝食後,7,日分,1",
        ]
    )
    [record] = records(api, code)
    assert record["medications"][0]["unit"]["name"] == name
    # 用法の候補を作るときも、単位で表を引く。
    assert [one["amount"] for one in record["medications"][0]["suggestedDosage"]["doses"]] == ["1"]
    saved = import_record(api, code)
    assert saved.status_code == 201
    slip = original(api, saved.json()["id"]).json()["slip"]
    assert items(slip["patient"]) == [("氏名", "見本 太郎", "name"), ("性別", name, "sex")]
    assert slip["groups"][0]["medicines"][0]["amount"] == f"1{name}"


def test_lines_before_the_first_date_are_reported(api: Api) -> None:
    """最初の調剤日より前にある薬は記録に入らないので、原文にだけ残ることを知らせる。"""
    early = "201,1,ﾃｽﾄ錠,3,錠,1,,1,,,"
    [record] = records(api, encode([VERSION, PATIENT, early, "5,20260401,1", PHARMACY, HOSPITAL]))
    assert record["medications"] == [] and record["warnings"] == ["kept_in_original"]
    # 調剤日が複数あれば、どの日の薬か分からないので、すべての記録で知らせる。
    [_, _, *lines] = simple()
    both = records(api, encode([VERSION, PATIENT, early, *lines, *lines]))
    assert [(len(one["medications"]), one["warnings"]) for one in both] == [(1, ["kept_in_original"])] * 2
    # 調剤日がなく、市販薬の記録だけになるときも同じである。
    [otc] = records(api, encode([VERSION, PATIENT, early, "3,見本かぜ薬,,,2,2,"]))
    assert [one["name"] for one in otc["medications"]] == ["見本かぜ薬"]
    assert otc["warnings"] == ["kept_in_original"]


@pytest.mark.parametrize(
    "line",
    [
        "301,1,【分１ 就寝前】,14,日分,1,1,,1",
        "301,9,薬のない用法,7,日分,1,1,,1",
        "55,薬のない医師,内科,1",
        PHARMACY.replace("駅前店", "別の店"),
        HOSPITAL.replace("見本病院", "別の病院"),
    ],
)
def test_lines_without_a_place_are_reported(api: Api, line: str) -> None:
    """記録に入れる場所のない行は、黙って落とさずに知らせる。読めたほかの内容は変えない。"""
    [expected] = records(api, encode(simple()))
    assert expected["warnings"] == []
    [record] = records(api, encode([*simple(), line]))
    assert record == {**expected, "warnings": ["kept_in_original"]}


def test_medications_before_the_doctor(api: Api) -> None:
    """医師の行より前の薬に、その医師を付けない。"""
    later = ["55,見本 次郎,内科,1", "201,2,後の錠,1,錠,1,,1,,,", "301,2,朝食後,7,日分,1,1,,1"]
    [record] = records(api, encode([*simple(), *later]))
    assert record["remarks"] == [{"kind": "doctor", "medications": ["後の錠"], "text": "見本 次郎（内科）"}]
    assert record["warnings"] == []


def test_older_versions(api: Api) -> None:
    """前の版の QR も、警告なしで同じに読む。新しい版だけを知らせる。"""
    [_, *lines] = simple()
    expected = records(api, encode([VERSION, *lines]))
    assert expected[0]["warnings"] == []
    # Ver.1 には、出力区分と、行の後ろのレコード作成者がない。
    assert records(api, encode(["JAHISTC01", *lines])) == expected
    first = [PATIENT, "5,20260401", "11,薬局,13,4,1234567", "51,病院,13,1,1234567", "55,医師,内科"]
    drug = ["201,1,ﾃｽﾄ錠,3,錠,1,", "301,1,毎食後,7,日分,1,1,"]
    [old] = records(api, encode(["JAHISTC01", *first, *drug]))
    assert (old["dispensedOn"], old["hospital"], old["pharmacy"]) == ("2026-04-01", "病院", "薬局")
    assert old["warnings"] == []
    assert [(one["name"], one["doseAmount"], one["days"]) for one in old["medications"]] == [("テスト錠", "3", 7)]
    for number in range(2, 9):
        assert records(api, encode([f"JAHISTC{number:02},1", *lines])) == expected
    [newer] = records(api, encode(["JAHISTC09,1", *lines]))
    assert newer == {**expected[0], "warnings": ["other_version"]}


@pytest.mark.parametrize(
    ("text", "expected"),
    [("S640107", "1989-01-07"), ("H010108", "1989-01-08"), ("R010501", "2019-05-01"), ("X010101", None), ("26", None)],
)
def test_dates(api: Api, text: str, expected: str | None) -> None:
    """西暦と和暦の両方を読む（別表 1）。"""
    [record] = records(api, encode(simple(date=text)))
    assert record["dispensedOn"] == expected


def test_other_line_ends(api: Api) -> None:
    """改行が LF だけでも、終わりの印（EOF）があっても、同じに読む。"""
    expected = records(api, encode(simple()))
    assert records(api, encode(simple(), "\n")) == expected
    ended = base64.b64decode(encode(simple())) + b"\x1a201,1,\x00"
    assert records(api, base64.b64encode(ended).decode()) == expected


def test_rejects_other_codes(api: Api) -> None:
    """お薬手帳でない QR を断る。混ざっていれば、お薬手帳だけを読む。"""
    website = base64.b64encode(b"https://example.com/").decode()
    assert read(api, website).json()["error"]["code"] == "unknown_code"
    assert read(api, encode([VERSION, PATIENT])).json()["error"]["code"] == "unknown_code"
    assert len(records(api, website, encode(simple()), encode(simple()))) == 1
    assert len(records(api, encode([*simple(), "911,12345678901234,1,1"]))) == 1


def split(lines: list[str], *cuts: int, key: str = "12345678901234") -> list[str]:
    """行の番号 `cuts` の前で分け、分割された QR の中身にする（仕様書 3.2.9 の（３））。"""
    edges = [1, *cuts, len(lines)]
    parts = [lines[start:end] for start, end in zip(edges, edges[1:])]
    return [encode([lines[0], *part, f"911,{key},{len(parts)},{number} "]) for number, part in enumerate(parts, 1)]


def test_split_codes(api: Api) -> None:
    """分割された QR を、どの順番で読んでも、分割しないものと同じに読む。"""
    for lines, cuts in ((SEVERAL_DOCTORS, (8, 14)), (TWO_DATES, (5, 10))):
        whole = records(api, encode(lines))
        parts = split(lines, *cuts)
        for order in permutations(parts):
            assert records(api, *order) == whole
        # 薬の途中で切れているので、揃うまで内容を返さない。
        assert read(api, parts[2], parts[0], parts[2]).json() == {
            "records": [],
            "progress": {"total": 3, "read": [1, 3]},
        }
    # 2 組が揃っていれば、両方を読む。
    others = split(simple("ﾍﾞﾂﾉ錠"), 6, key="2")
    assert len(records(api, others[1], *parts, others[0])) == 4


def test_rejects_wrong_splits(api: Api) -> None:
    """別の組が混ざったものと、番号の正しくないものを、つなげずに断る。"""

    def error(*codes: str) -> str:
        """読み取りと登録の両方で断られることを確かめ、失敗の種類を返す。"""
        failed = read(api, *codes).json()["error"]["code"]
        body = {"codes": list(codes), "record": 0, "prescription": prescription()}
        assert api("post", "/code-imports", body).json()["error"]["code"] == failed
        return failed

    first, second = split(simple(), 6)
    other = split(simple("ﾍﾞﾂﾉ錠"), 6, key="2")
    assert error(first, other[1]) == "mixed_codes"
    assert error(first, encode(simple())) == "mixed_codes"
    assert error(first, *other) == "mixed_codes"
    # ID が同じでも、同じ番号の中身が違えば、別の組である。
    assert error(first, second, split(simple("ﾍﾞﾂﾉ錠"), 6)[0]) == "mixed_codes"
    for control in (
        "1,2,3",
        "1,2,0",
        "1,2,",
        "1,0,1",
        "1,-2,1",
        "1,1.5,1",
        "1,999,1",
        "1,17,1",
        "1,x,y",
        "",
        "1,1e9,1",
    ):
        assert error(encode([*simple(), f"911,{control}"])) == "split_code"
    # 揃っていないものは、登録もできない。
    body = {"codes": [first], "record": 0, "prescription": prescription()}
    assert api("post", "/code-imports", body).json()["error"]["code"] == "split_code"
    assert api("get", "/prescriptions").json()["prescriptions"] == []


def test_split_codes_are_one_original(server: Server) -> None:
    """分割された QR から登録すると、つないだ原文を残す。分割しない QR を読んでも、登録済みになる。"""
    api = server.member("splitter")
    codes = split(simple(), 6)
    body = {"codes": codes[::-1], "record": 0, "prescription": prescription()}
    saved = api("post", "/code-imports", body)
    assert saved.status_code == 201
    assert sources(server, saved.json()["id"]) == [base64.b64decode(encode(simple()))]
    registered = {"id": saved.json()["id"], "trashed": False}
    for same in (codes, [encode(simple())], split(simple(), 3, 5, key="9")):
        assert records(api, *same)[0]["registered"] == registered


def test_rejects_hostile_input(server: Server, api: Api) -> None:
    """形式の違う入力、大きすぎる入力、ログインしていない要求を断る。"""
    code = encode(simple())
    for codes in ([], ["これは Base64 ではない"], [""], [code] * 17, ["A" * 64_004]):
        assert api("post", "/code-readings", {"codes": codes}).status_code == 400
    # 薬と注意を増やした QR で、大きな応答を作らせない。
    many = [line for _ in range(101) for line in ("201,1,a,1,g", "391,1,b")]
    assert read(api, encode([VERSION, "5,20260401", *many])).status_code == 400
    # 長い患者の行を、調剤日ごとに繰り返させる。小さな QR からメモリーを使い切る結果を作らせず、不具合（500）にもしない。
    repeated = encode([VERSION, "1," + "a" * 23_000, *["5,20260401"] * 2_000])
    body = {"codes": [repeated], "record": 0, "prescription": prescription()}
    for response in (read(api, repeated), api("post", "/code-imports", body)):
        assert (response.status_code, response.json()["error"]["code"]) == (400, "invalid_request")
    assert read(server.connect(), code).status_code == 401
    # 埋め込まれた HTML も、ただの文字として返す。
    [record] = records(api, encode(simple("<script>alert(1)</script>")))
    assert record["medications"][0]["name"] == "<script>alert(1)</script>"


def test_reading_leaves_nothing(server: Server) -> None:
    """読んだだけでは、記録にも、入力の候補にも、ログにも残らない。"""
    api = server.member("looker")
    records(api, encode(simple("ﾋﾐﾂﾉｸｽﾘ", patient="1,秘密 花子,2,19800101,,,,,,,")))
    read(api, base64.b64encode(b"SECRETCODE").decode())
    assert api("get", "/prescriptions").json()["prescriptions"] == []
    assert api("get", "/choices").json() == {"conditions": [], "hospitals": [], "pharmacies": []}
    assert "筒" not in [one["name"] for one in api("get", "/units").json()["units"]]
    logs = docker("logs", server.container.id)
    assert not any(word in logs for word in ("秘密", "ヒミツ", "SECRETCODE", "見本"))


def import_record(api: Api, code: str, record: int = 0, **changes: Any) -> httpx.Response:
    """読み取った記録を、確かめた内容で登録する。"""
    return api("post", "/code-imports", {"codes": [code], "record": record, "prescription": prescription(**changes)})


def sources(server: Server, *ids: int) -> list[bytes]:
    """DB に残っている原文を返す。指定した記録のものがなければ含めない。"""
    query = f"SELECT hex(payload) AS payload FROM code_sources WHERE prescription_id IN ({','.join(map(str, ids))})"
    script = (
        "const D=require('better-sqlite3');const d=new D('/data/medoteh.sqlite',{readonly:true});"
        "for(const row of d.prepare(process.argv[1]).all())console.log(row.payload)"
    )
    return [bytes.fromhex(line) for line in docker("exec", server.container.id, "node", "-e", script, query).split()]


def test_import_keeps_the_original(server: Server) -> None:
    """確かめて直した内容と、その記録の部分だけの原文を残す。原文は記録の応答に出さない。"""
    api = server.member("importer")
    code = encode(TWO_DATES)
    saved = import_record(api, code, 1, hospital="直した病院")
    assert saved.status_code == 201 and saved.json()["hospital"] == "直した病院"
    [source] = sources(server, saved.json()["id"])
    text = source.decode("cp932")
    assert "ﾐﾎﾝCR錠" in text and "見本 太郎" in text
    assert "ﾐﾎﾝ錠30mg" not in text and "ﾐﾎﾝ鎮痛薬" not in text
    # 残した原文だけから、同じ記録を読み直せる。
    [again] = records(api, base64.b64encode(source).decode())
    before = records(api, code)
    assert again == before[1]
    assert [one["registered"] for one in before] == [None, {"id": saved.json()["id"], "trashed": False}, None]
    assert "太郎" not in api("get", "/prescriptions").text + api("get", "/choices").text


def original(api: Api, record: int) -> httpx.Response:
    """記録の原文を開く。"""
    return api("get", "/prescriptions/{id}/original", id=record)


def test_original_is_described(server: Server) -> None:
    """画面に欄がない項目も、見出しを付けて見せる。知らない行と項目も落とさない。"""
    api = server.member("describer")
    person = "1,見本 太郎,1,S550101,000-0000,見本市 1-2,03-0000-0000,見本 花子,Ａ＋,50.5,ﾐﾎﾝ ﾀﾛｳ"
    unknown = ["999,新しい,行,1", "constructor,<b>x</b>"]
    lines = [VERSION, person, "2,1,乳製品,2", "2,constructor,謎,1", "5,20260231,1", PHARMACY + ",後の項目"]
    drug = ["201,1,ﾃｽﾄ錠,3,錠,4,1234567F1234,1,【般】テスト錠,1,", "301,1,【分３】,7,日分,1,1,,1"]
    lines += [*drug, *unknown]
    record = import_record(api, encode(lines)).json()["id"]
    response = original(api, record)
    assert response.status_code == 200
    body = response.json()
    # 元の文字は、半角のカタカナも変えない。
    assert body["text"] == "".join(line + "\r\n" for line in lines)

    sections = [
        (one["title"], [(item["label"], item["day"] or item["text"]) for item in one["items"]])
        for one in body["sections"]
    ]
    assert sections == [
        ("データの版", [("版", "JAHISTC08"), ("出力区分", "医療機関・薬局から患者へ")]),
        (
            "患者",
            [
                ("氏名", "見本 太郎"),
                ("性別", "男"),
                ("生年月日", "1980-01-01"),
                ("郵便番号", "000-0000"),
                ("住所", "見本市 1-2"),
                ("電話番号", "03-0000-0000"),
                ("緊急連絡先", "見本 花子"),
                ("血液型", "Ａ＋"),
                ("体重（kg）", "50.5"),
                ("氏名（カナ）", "ミホン タロウ"),
            ],
        ),
        ("患者の特記", [("種別", "アレルギー歴"), ("内容", "乳製品"), ("作成者", "患者等")]),
        # 表にないコードと、存在しない日付は、書かれたまま見せる。
        ("患者の特記", [("種別", "constructor"), ("内容", "謎")]),
        ("調剤などの日", [("日付", "20260231")]),
        (
            "調剤した薬局・医療機関",
            [
                ("名称", "株式会社 見本薬局 駅前店"),
                ("都道府県", "東京"),
                ("点数表", "調剤"),
                ("コード", "1234567"),
                (None, "後の項目"),
            ],
        ),
        (
            "薬",
            [
                ("RP 番号", "1"),
                ("薬品名", "テスト錠"),
                ("用量", "3"),
                ("単位", "錠"),
                ("コードの種別", "YJ コード"),
                ("薬品コード", "1234567F1234"),
                ("一般名", "【般】テスト錠"),
            ],
        ),
        (
            "用法",
            [("RP 番号", "1"), ("用法", "【分３】"), ("調剤数量", "7"), ("調剤単位", "日分"), ("剤形", "内服")],
        ),
        (None, [(None, unknown[0])]),
        (None, [(None, unknown[1])]),
    ]

    # 仕様書にある行だけなら、どの行と項目の見出しも分かる。
    for lines in (SEVERAL_DOCTORS, TWO_DATES):
        for index in range(len(records(api, encode(lines)))):
            shown = original(api, import_record(api, encode(lines), index).json()["id"]).json()["sections"]
            assert all(one["title"] and all(item["label"] for item in one["items"]) for one in shown)


def items(entries: list[dict[str, Any]]) -> list[tuple[str | None, str, str | None]]:
    """シールの項目を、見出し、値、個人に関わる項目の種類の組に直す。"""
    return [(one["label"], one["day"] or one["text"], one["personal"]) for one in entries]


def test_original_is_laid_out_as_a_slip(server: Server) -> None:
    """原文をシールの形に並べ、個人に関わる項目に種類を付ける（R-24b）。コードは省き、知らない項目は落とさない。"""
    api = server.member("printer")
    person = "1,見本 太郎,1,S550101,000-0000,見本市 1-2,03-0000-0000,見本 花子,Ａ＋,50.5,ﾐﾎﾝ ﾀﾛｳ,後の版の項目"
    lines = [VERSION, person, "2,1,乳製品,1", "2,constructor,謎,1", "4,飲みにくい,R020401,2", "5,R020410,1"]
    lines += [PHARMACY, "15,薬剤師 太郎,03-1111-1111,1", HOSPITAL, "55,見本 次郎,内科,1"]
    lines += ["201,1,ﾃｽﾄ錠,多め,Ｔ,4,1234567F1234,1,【般】テスト錠,1,", "281,1,粉砕,1", "201,1,ﾃｽﾄ散,1.50,ｇ,1,,1,,,"]
    lines += ["301,1,【分３】,7,日分,1,1,,1", "311,1,一包化,1", "391,1,眠くなる,1", "501,備考の文,1"]
    lines += ["701,薬剤師 次郎,見本薬局,03-2222-2222,,,1", "999,新しい,行"]
    record = import_record(api, encode(lines)).json()["id"]
    response = original(api, record)
    slip = response.json()["slip"]
    assert slip["day"] == "2020-04-10"
    assert items(slip["patient"]) == [
        ("氏名", "見本 太郎", "name"),
        ("カナ", "ミホン タロウ", "name"),
        ("性別", "男", "sex"),
        ("生年月日", "1980-01-01", "birthday"),
        ("郵便番号", "000-0000", "address"),
        ("住所", "見本市 1-2", "address"),
        ("電話番号", "03-0000-0000", "phone"),
        ("緊急連絡先", "見本 花子", "emergency"),
        ("血液型", "Ａ＋", "body"),
        ("体重（kg）", "50.5", "body"),
        ("アレルギー歴", "乳製品", "history"),
        ("特記", "謎", "history"),
    ]
    assert items(slip["prescriber"]) == [
        ("医療機関", "医療法人 見本病院", "hospital"),
        ("処方医", "見本 次郎", "doctor"),
        ("診療科", "内科", "doctor"),
    ]
    assert items(slip["dispenser"]) == [
        ("薬局", "株式会社 見本薬局 駅前店", "pharmacy"),
        ("薬剤師・医師", "薬剤師 太郎", "pharmacist"),
        ("連絡先", "03-1111-1111", "pharmacist"),
    ]
    [group] = slip["groups"]
    # 読めない量は、書かれたまま見せる。
    assert [(one["name"], one["amount"]) for one in group["medicines"]] == [
        ("テスト錠", "多め錠"),
        ("テスト散", "1.5g"),
    ]
    assert items(group["medicines"][0]["notes"]) == [("一般名", "【般】テスト錠", None), ("補足", "粉砕", None)]
    assert (group["form"], group["usage"], group["quantity"]) == ("internal", ["【分３】", "一包化"], "7日分")
    assert items(group["notes"]) == [("注意", "眠くなる", None)]
    # 後の版で足された項目と知らない行は、何が入るか分からないので、黒塗りにできるようにする。
    assert items(slip["notes"]) == [
        (None, "後の版の項目", "note"),
        ("手帳のメモ", "飲みにくい", "note"),
        ("入力日", "2020-04-01", None),
        ("かかりつけ薬剤師", "薬剤師 次郎", "pharmacist"),
        ("勤務先の薬局", "見本薬局", "pharmacy"),
        ("連絡先", "03-2222-2222", "pharmacist"),
        ("備考", "備考の文", "note"),
        (None, "999,新しい,行", "note"),
    ]


def test_slips_of_doctors_and_otc(server: Server) -> None:
    """医師が何人もいれば、薬ごとに書く。市販薬には、その成分を付ける。病院が渡した薬では、薬局と呼ばない。"""
    api = server.member("example-printer")
    several = original(api, import_record(api, encode(SEVERAL_DOCTORS)).json()["id"]).json()["slip"]
    assert [one["text"] for one in several["prescriber"]] == ["医療法人 見本病院"]
    assert [len(one["medicines"]) for one in several["groups"]] == [2, 1, 1, 1, 1, 1]
    assert [items(one["notes"])[0][1] for one in several["groups"]] == ["見本 次郎"] * 5 + ["見本 四郎"]
    otc = original(api, import_record(api, encode(TWO_DATES), 2).json()["id"]).json()["slip"]
    [buffered, cold] = [group["medicines"][0] for group in otc["groups"]]
    assert otc["day"] is None and cold == {"name": "見本かぜ薬", "amount": None, "notes": []}
    assert [one["text"] for one in buffered["notes"]] == ["R080401", "R080403", "見本成分"]
    clinic = [VERSION, PATIENT, "5,R020410,1", "11,見本医院,13,1,1234567,,,,1", "201,1,ﾃｽﾄ錠,1,錠,1,,1,,,"]
    slip = original(api, import_record(api, encode(clinic)).json()["id"]).json()["slip"]
    assert items(slip["dispenser"]) == [("医療機関", "見本医院", "hospital")]


@pytest.mark.parametrize("serial", ["", "1"])
def test_otc_medicines_are_never_grouped(server: Server, serial: str) -> None:
    """市販薬の番号（表 3-12）が空でも、重なっていても、薬を 1 つずつ別のまとまりにする。"""
    api = server.member(f"otc-serial-{serial or 'none'}")
    code = encode([VERSION, *(f"3,{name},,,2,{serial}," for name in ("見本薬A", "見本薬B", "見本薬C"))])
    slip = original(api, import_record(api, code).json()["id"]).json()["slip"]
    names = [[one["name"] for one in group["medicines"]] for group in slip["groups"]]
    assert names == [["見本薬A"], ["見本薬B"], ["見本薬C"]]


def test_original_is_only_for_the_owner(server: Server) -> None:
    """持ち主だけが原文を見られる。ほかの人には、管理者にも、原文があることを知らせない。"""
    api, other = server.member("keeper"), server.member("peeper")
    code = encode(simple(patient="1,秘密 花子,2,19800101,,,,,,,"))
    record = import_record(api, code).json()["id"]
    by_hand = api("post", "/prescriptions", prescription()).json()["id"]
    listed = {one["id"]: one["hasOriginal"] for one in api("get", "/prescriptions").json()["prescriptions"]}
    assert listed == {record: True, by_hand: False}
    assert "秘密" in original(api, record).text
    # 記録を直しても、原文は変わらない。
    [drug] = api("get", "/prescriptions/{id}", id=record).json()["medications"]
    changed = api("put", "/prescriptions/{id}", prescription(medications=[medication(id=drug["id"])]), id=record)
    assert changed.status_code == 200 and changed.json()["hasOriginal"] is True
    assert "秘密" in original(api, record).text

    missing = original(api, 999_999)
    assert missing.status_code == 404
    for viewer, target in ((other, record), (server.admin, record), (other, by_hand), (api, by_hand)):
        response = original(viewer, target)
        assert (response.status_code, response.json()) == (404, missing.json())
    assert original(server.connect(), record).status_code == 401

    # ごみ箱にある間は、持ち主にも見せない。元に戻すと見られ、完全に消すと残らない。
    api("delete", "/prescriptions/{id}", id=record)
    assert original(api, record).json() == missing.json()
    api("post", "/trash/{id}/restoration", id=record)
    assert original(api, record).status_code == 200
    api("delete", "/prescriptions/{id}", id=record)
    api("delete", "/trash/{id}", id=record)
    assert original(api, record).json() == missing.json()
    assert "秘密" not in docker("logs", server.container.id)


def test_same_code_is_registered_once(server: Server) -> None:
    """同じ内容は 1 度だけ登録できる。ごみ箱にあれば戻し、完全に消せばまた登録できる。"""
    api, other = server.member("repeater"), server.member("sibling")
    code = encode(simple())
    first = import_record(api, code).json()["id"]
    assert import_record(api, code).json()["error"]["code"] == "already_imported"
    assert len(api("get", "/prescriptions").json()["prescriptions"]) == 1
    # ほかの人が登録していることは伝えない。
    assert records(other, code)[0]["registered"] is None
    assert import_record(other, code).status_code == 201

    api("delete", "/prescriptions/{id}", id=first)
    assert records(api, code)[0]["registered"] == {"id": first, "trashed": True}
    assert import_record(api, code).status_code == 409
    assert api("delete", "/trash/{id}", id=first).status_code == 204
    assert sources(server, first) == []
    assert records(api, code)[0]["registered"] is None
    assert import_record(api, code).status_code == 201


def test_simultaneous_imports(server: Server) -> None:
    """2 度押しても、2 台から同時に送っても、記録は 1 件だけになる。"""
    api = server.member("hurrier")
    code = encode(simple())
    with ThreadPoolExecutor(4) as pool:
        statuses = [one.status_code for one in pool.map(lambda _: import_record(api, code), range(4))]
    assert sorted(statuses) == [201, 409, 409, 409]
    assert len(api("get", "/prescriptions").json()["prescriptions"]) == 1


def test_import_rejects_bad_input(server: Server) -> None:
    """読めない QR、ない番号、足りない内容では、何も登録しない。"""
    api = server.member("breaker")
    code = encode(simple())
    assert import_record(api, base64.b64encode(b"other").decode()).json()["error"]["code"] == "unknown_code"
    for changes in ({"record": 1}, {"record": -1}, {"medications": []}, {"visitedOn": None, "dispensedOn": None}):
        assert import_record(api, code, **changes).status_code == 400
    # 登録の途中で失敗したら、原文だけが残らず、直して登録し直せる。
    assert import_record(api, code, medications=[medication(id=1)]).status_code == 400
    assert import_record(server.connect(), code).status_code == 401
    assert api("get", "/prescriptions").json()["prescriptions"] == []
    assert import_record(api, code).status_code == 201


def test_deleted_account_leaves_no_source(start_container: Callable[..., Container]) -> None:
    """アカウントを完全に消すと、原文も消える。"""
    server = set_up(start_container("-e", "MEDOTEH_TLS=off", "-e", "MEDOTEH_TRUST_PROXY=true"))
    api = server.member("leaver")
    record = import_record(api, encode(simple())).json()["id"]
    assert len(sources(server, record)) == 1
    user = server.id_of("leaver")
    assert server.admin("delete", "/users/{id}", id=user).status_code == 204
    server.container.sql("UPDATE users SET deleted_at = ? WHERE id = ?", ago(days=31), user)
    docker("restart", server.container.id)
    server.container.wait_until_healthy()
    assert sources(server, record) == []


def test_holder(server: Server) -> None:
    """覚えた持ち主と違う人の QR を見分ける。氏名は、本人のほかには見せない。"""
    api = server.member("holder")

    def is_holder(patient: str) -> bool | None:
        """この患者の QR が、手帳の持ち主のものか。"""
        return records(api, encode(simple(patient=patient)))[0]["patient"]["isHolder"]

    assert is_holder(PATIENT) is None
    assert api("put", "/account/holder", {"name": "  見本　太郎 "}).status_code == 204
    assert api("get", "/session").json()["user"]["holder"] == {"name": "見本　太郎"}
    assert is_holder(PATIENT) is True
    assert is_holder("1,見本太郎,1,S550101") is True
    assert is_holder("1,見本 花子,2,19600101,,,,,,,") is False
    # 氏名がカナで書かれていても、カナで覚えていれば見分けられる。
    api("put", "/account/holder", {"name": "ミホン タロウ"})
    assert is_holder("1,ﾐﾎﾝ ﾀﾛｳ,1,S550101") is True and is_holder(PATIENT + "ﾐﾎﾝ ﾀﾛｳ") is True

    assert "ミホン" not in server.admin("get", "/users").text + server.admin("get", "/session").text
    # 違う人の QR でも、登録は止めない。
    assert import_record(api, encode(simple(patient="1,見本 花子,2,19600101"))).status_code == 201
    assert api("put", "/account/holder", {"name": None}).status_code == 204
    assert is_holder(PATIENT) is None
    for name in ("", "　", "あ" * 101):
        assert api("put", "/account/holder", {"name": name}).status_code == 400
    assert server.connect()("put", "/account/holder", {"name": "a"}).status_code == 401
