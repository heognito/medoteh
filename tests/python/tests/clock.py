"""テストで使う時計。

本物の時刻に頼ると、実行した時刻によって、たまに失敗する。ファイルごとに始まりの時刻を決め、そこから進む時計を使う。
コンテナの中の Node.js も、`clock.cjs` で同じだけずらす。
"""

import os
import time as real_time
from datetime import UTC, datetime, timedelta
from pathlib import Path

PRELOAD = Path(__file__).with_name("clock.cjs")

# 時刻を選んでいないファイルは、この時刻に始める。東京の昼なので、朝の回（8:00）は過ぎ、夕の回（19:00）はこれからになる。
USUAL = datetime(2026, 4, 1, 3, 0, tzinfo=UTC)

# 時刻に関わるファイルを、すべて動かす時刻。どれも、テストの間に「時」が変わらないよう、時の前半に始める。
# テストの利用者は、決めなければ東京（UTC+9）にいる。
TIMES = {
    "noon": USUAL,
    # 東京だけ日付が変わっている。UTC では前の日になる。
    "after-midnight": datetime(2026, 6, 15, 15, 5, tzinfo=UTC),
    # 朝の回の直後。UTC では、まだ前の日で前の月の終わりになる。
    "after-morning": datetime(2026, 6, 30, 23, 5, tzinfo=UTC),
    # 夕の回の直後。
    "after-evening": datetime(2026, 9, 14, 10, 5, tzinfo=UTC),
    # 1 日と 1 年が終わる直前。
    "year-end": datetime(2026, 12, 31, 14, 20, tzinfo=UTC),
    # うるう日の、朝の回の前。
    "leap-day": datetime(2028, 2, 28, 22, 20, tzinfo=UTC),
    # アメリカの東部で、夏時間が始まる直前。
    "summer-time": datetime(2026, 3, 8, 6, 20, tzinfo=UTC),
}

_shift = timedelta()


def start_at(at: datetime | None) -> None:
    """今を `at` にする。`None` なら、本物の時刻に戻す。"""
    global _shift
    # ミリ秒にそろえ、コンテナの時計とのずれをなくす。
    _shift = timedelta(milliseconds=round((at - datetime.now(UTC)) / timedelta(milliseconds=1))) if at else timedelta()


def now() -> datetime:
    """テストの中での今（UTC）。"""
    return datetime.now(UTC) + _shift


def time() -> float:
    """テストの中での今を、UNIX 時間（秒）で返す。"""
    return real_time.time() + _shift.total_seconds()


def container_arguments() -> list[str]:
    """コンテナの時計を、同じだけずらす `docker run` の引数。"""
    if not _shift:
        return []
    shift = f"MEDOTEH_TEST_CLOCK_SHIFT_MS={round(_shift / timedelta(milliseconds=1))}"
    return ["-v", f"{PRELOAD}:/clock.cjs:ro", "-e", "NODE_OPTIONS=--require=/clock.cjs", "-e", shift]


def chosen_times() -> dict[str, datetime] | None:
    """`MEDOTEH_TEST_NOW` で選ばれた時刻。失敗を調べるときと、ほかの時刻を試すときに使う。

    カンマで区切って、いくつも書ける。`TIMES` のないファイルでは、最初のものだけを使う。例: `2026-12-31T14:20:00Z`
    """
    chosen = os.environ.get("MEDOTEH_TEST_NOW")
    return {at: datetime.fromisoformat(at) for at in chosen.split(",")} if chosen else None
