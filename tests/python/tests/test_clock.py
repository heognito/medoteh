"""テストで使う時計（clock.py）のテスト。ずれていると、ほかのテストが、違う時刻を確かめたまま通ってしまう。"""

import json
from datetime import UTC, datetime, timedelta

import clock
from conftest import Server, docker
from test_stock import query

# どの時刻に実行しても、同じ結果になることを確かめる。
TIMES = clock.TIMES


def test_container_shares_the_clock(server: Server) -> None:
    """コンテナの中のコマンドとサーバーの時計が、どちらもテストと同じ時刻を指す。"""
    script = "JSON.stringify([new Date(), Date.now(), new Date(5).getTime(), new Date() instanceof Date])"
    before = clock.now()
    [made, now, given, is_date] = json.loads(docker("exec", server.container.id, "node", "-p", script))
    for at in (datetime.fromisoformat(made), datetime.fromtimestamp(now / 1000, UTC)):
        assert before - timedelta(seconds=1) < at < clock.now() + timedelta(seconds=1)
    assert (given, is_date) == (5, True)

    before = clock.now()
    server.create("clock")
    [user] = query(server.container, "select created_at from users where login_name = 'clock'")
    created = datetime.fromtimestamp(user["created_at"] / 1000, UTC)
    assert before - timedelta(seconds=1) < created < clock.now() + timedelta(seconds=1)
