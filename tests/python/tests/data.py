"""テストで使う入力。実在する患者の情報は入れない。"""

import base64
import hmac
import struct
import time
from typing import Any

import clock


def shared_unit(code: str) -> dict[str, Any]:
    """共通の単位を指す値。"""
    return {"code": code, "name": None}


def own_unit(name: str) -> dict[str, Any]:
    """利用者の単位を指す値。まだなければ足される。"""
    return {"code": None, "name": name}


def dose(slot: str | None, amount: str | None = "1", timing: int | None = None) -> dict[str, Any]:
    """時間帯か、自分の時刻に飲む 1 回分。"""
    return {"slot": slot, "timing": None if timing is None else {"id": timing}, "amount": amount}


def scheduled(*doses: dict[str, Any], **changes: Any) -> dict[str, Any]:
    """決まった時に飲む用法。省略すると、朝食後と夕食後に 1 ずつとする。"""
    return {
        "kind": "scheduled",
        "mealRelation": "after_meal",
        "doses": list(doses) or [dose("morning"), dose("evening")],
        "dayRule": "daily",
        "weekdays": [],
        **changes,
    }


def as_needed(**changes: Any) -> dict[str, Any]:
    """痛いときに 1 回 1 錠、1 日 3 回まで、4 時間空けて飲む頓服の用法。"""
    return {
        "kind": "as_needed",
        "situations": ["pain"],
        "otherSituation": None,
        "amount": "1",
        "dailyLimit": 3,
        "intervalHours": 4,
        **changes,
    }


def medication(**changes: Any) -> dict[str, Any]:
    """1 日 1.5 錠を 7 日分の内服の処方薬。`changes` の項目だけを置き換える。"""
    return {
        "id": None,
        "kind": "prescription",
        "name": "テスト薬",
        "dosageForm": "internal",
        "doseAmount": "1.5",
        "unit": shared_unit("tablet"),
        "dosage": None,
        "usage": "毎食後",
        "days": 7,
        "totalOverride": None,
        "acquired": True,
        "shop": None,
        "purchasedOn": None,
        "paidYen": None,
        "tracking": {"firstDoseAt": None},
        **changes,
    }


def prescription(**changes: Any) -> dict[str, Any]:
    """処方薬が 1 つの受診の記録。`changes` の項目だけを置き換える。"""
    return {
        "kind": "visit",
        "visitedOn": "2026-04-01",
        "dispensedOn": "2026-04-02",
        "hospital": "テスト病院",
        "pharmacy": "テスト薬局",
        "conditions": ["花粉症"],
        "hospitalPaidYen": 1200,
        "pharmacyPaidYen": 0,
        "note": "",
        "medications": [medication()],
        **changes,
    }


def self_purchase(*medications: dict[str, Any], **changes: Any) -> dict[str, Any]:
    """自己購入の記録。薬は `medication(kind="otc")` で作って渡す。"""
    visit_only = ("visitedOn", "dispensedOn", "hospital", "pharmacy", "hospitalPaidYen", "pharmacyPaidYen")
    empty = dict.fromkeys(visit_only)
    return prescription(kind="self_purchase", conditions=[], medications=list(medications), **{**empty, **changes})


def code_record(**changes: Any) -> dict[str, Any]:
    """QR から読み取った、処方薬が 1 つの記録。`changes` の項目だけを置き換える。"""
    drug = {
        "kind": "prescription",
        "name": "読み取った薬",
        "dosageForm": "internal",
        "doseAmount": "3",
        "unit": {"code": "tablet", "name": None, "icon": "tablet"},
        "usage": "【分３ 毎食後服用】",
        "suggestedDosage": None,
        "days": 7,
        "takenFrom": None,
        "takenUntil": None,
    }
    return {
        "patient": {"name": "見本 太郎", "isHolder": None},
        "kind": "visit",
        "visitedOn": None,
        "dispensedOn": "2026-04-01",
        "hospital": "テスト病院",
        "pharmacy": "テスト薬局",
        "medications": [drug],
        "remarks": [{"kind": "doctor", "medications": [], "text": "見本 次郎（内科）"}],
        "warnings": [],
        "registered": None,
        **changes,
    }


def totp(secret: str, offset: int = 0) -> str:
    """認証アプリと同じ方法（RFC 6238）で、6 桁のコードを計算する。

    Args:
        secret: Base32 の鍵。
        offset: 今から何枠ずらすか。1 枠は 30 秒。
    """
    now = clock.time()
    if now % 30 > 25:
        # 計算してから送るまでに枠が変わると、結果が不安定になる。
        time.sleep(30 - now % 30)
    step = int(clock.time()) // 30 + offset
    digest = hmac.new(base64.b32decode(secret), struct.pack(">Q", step), "sha1").digest()
    start = digest[-1] & 0x0F
    return f"{(struct.unpack('>I', digest[start : start + 4])[0] & 0x7FFFFFFF) % 1_000_000:06}"
