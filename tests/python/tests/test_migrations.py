"""データの更新のテスト（docs/development/versioning.md）。"""

import json
import os
import shutil
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest

import clock
from conftest import docker
from contract import ROOT

# 共有フォルダーのファイルを、テストの側からも読んで消せるように、同じ利用者で動かす。
AS_ME = ["--user", f"{os.getuid()}:{os.getgid()}"]

RUN = """
  const { runMigrations } = await import("/app/src/server/db/migrate.ts");
  const [migrationsFolder, appVersion] = process.argv.slice(1);
  try {
    runMigrations({ databaseFile: "/work/data/medoteh.sqlite", migrationsFolder, backupsDir: "/work/data/backups", appVersion });
    console.log("RESULT ok");
  } catch (error) { console.log("RESULT " + error.message); }
"""


@dataclass
class Workspace:
    """使い捨ての DB と、SQL を足したマイグレーションの置き場所。"""

    image: str
    root: Path

    @property
    def data(self) -> Path:
        """データの置き場所。"""
        return self.root / "data"

    @property
    def backups(self) -> list[Path]:
        """控えの一覧。古い順に並ぶ。"""
        return sorted((self.data / "backups").glob("*"))

    def folder(self, name: str, *, extra: str, when: int | None = None) -> str:
        """本物のマイグレーションを写し、次の版の代わりに SQL を 1 つ足したフォルダーを作る。

        Args:
            name: フォルダーの名前。
            extra: 最後に足す SQL。
            when: 足す SQL を作った時刻。省略すると、最後のものより後にする。

        Returns:
            コンテナの中でのパス。
        """
        target = self.root / name
        shutil.copytree(ROOT / "drizzle", target)
        journal_file = target / "meta" / "_journal.json"
        journal = json.loads(journal_file.read_text())
        entries = journal["entries"]
        created = when if when is not None else entries[-1]["when"] + 1
        entries.append({**entries[-1], "idx": len(entries), "when": created, "tag": "9999_extra"})
        (target / "9999_extra.sql").write_text(extra)
        journal_file.write_text(json.dumps(journal))
        return f"/work/{name}"

    def migrate(self, folder: str = "/app/drizzle", version: str = "0.1.0") -> str:
        """適用し、`ok` か、失敗の理由を返す。"""
        self.data.mkdir(exist_ok=True)
        command = ["run", "--rm", "--network", "none", *AS_ME, "-v", f"{self.root}:/work", self.image]
        output = docker(*command, "node", "--input-type=module", "-e", RUN, folder, version)
        return output.split("RESULT ")[1]

    def query(self, sql: str, *values: Any, file: Path | None = None) -> list[tuple[Any, ...]]:
        """DB を読み書きする。"""
        connection = sqlite3.connect(file or self.data / "medoteh.sqlite")
        try:
            with connection:
                return connection.execute(sql, values).fetchall()
        finally:
            connection.close()


@pytest.fixture
def work(image: str, tmp_path: Path) -> Workspace:
    """空の作業場所。"""
    return Workspace(image, tmp_path)


def test_backup_can_be_restored(work: Workspace) -> None:
    """更新しても記録が残る。手順書のとおりに控えへ戻し、前の版でも、もう一度新しい版でも起動できる。"""
    new = work.folder("new", extra="ALTER TABLE `users` ADD `added` text")
    assert work.migrate(version="0.1.0") == "ok"
    assert work.backups == []  # 新しく作るときは、控えるものがない。
    work.query("insert into users (id, login_name, login_key, password_hash, created_at) values (1, 'a', 'a', 'x', 1)")
    assert work.migrate(new, "0.2.0") == "ok"
    assert work.query("select login_name, added from users") == [("a", None)]
    # 控えは、更新前の形のまま読める。記録が入っているので、本人のほかには読ませない。
    [backup] = work.backups
    assert backup.name.startswith("medoteh-v0.1.0-")
    assert backup.stat().st_mode & 0o077 == 0 and backup.parent.stat().st_mode & 0o077 == 0
    assert work.query("select login_name from users", file=backup) == [("a",)]
    assert "added" not in [column[1] for column in work.query("pragma table_info(users)", file=backup)]
    assert "新しい版" in work.migrate(version="0.1.0")

    for file in work.data.glob("medoteh.sqlite*"):
        file.unlink()
    shutil.copy(backup, work.data / "medoteh.sqlite")
    assert work.migrate(version="0.1.0") == "ok"
    assert work.migrate(new, "0.2.0") == "ok"
    assert work.query("select login_name from users") == [("a",)]


ADD_ENTRY = "insert into stock_entries values (null, 1, ?, ?, ?, ?, 1)"


def add_dose(work: Workspace) -> None:
    """残量を数えている薬と、自動の残量から減らした 1 回分を足す。"""
    work.query("insert into users (id, login_name, login_key, password_hash, created_at) values (1, 'a', 'a', 'x', 1)")
    work.query(
        "insert into prescriptions (id, user_id, kind, note, created_at, updated_at) values (1, 1, 'visit', '', 1, 1)"
    )
    work.query(
        "insert into medications (id, prescription_id, position, kind, name, dosage_form, unit_id, usage, source)"
        " select 1, 1, 0, 'prescription', 'テスト薬', 'internal', id, '', 'manual' from units limit 1"
    )
    work.query("insert into dose_schedules values (1, 1, '2026-04-01', 1, 1, null)")
    work.query(
        "insert into dose_events (id, schedule_id, scheduled_at, day, dose_key, time_zone, amount)"
        " values (1, 1, 1, '2026-04-01', 'slot:morning', 'Asia/Tokyo', 100000)"
    )
    work.query(ADD_ENTRY, "auto", 700_000, "start", None)
    work.query(ADD_ENTRY, "auto", -100_000, "dose", 1)


def test_database_rejects_double_decrease(work: Workspace) -> None:
    """自動の残量の二重の減算は、DB の制約が断る。手動の残量と「飲まなかった」は、何度でもやり直せる。"""
    assert work.migrate() == "ok"
    add_dose(work)
    for _ in range(2):
        work.query(ADD_ENTRY, "manual", -100_000, "dose", 1)
    for reason in ("skip", "unskip") * 2:
        work.query(ADD_ENTRY, "auto", 100_000, reason, 1)
    work.query(ADD_ENTRY, "auto", 100_000, "cancel", 1)
    for reason in ("dose", "cancel"):
        with pytest.raises(sqlite3.IntegrityError):
            work.query(ADD_ENTRY, "auto", -100_000, reason, 1)


def test_nothing_happens_without_new_migrations(work: Workspace) -> None:
    """形が変わらない更新では控えを取らない。形が同じなら、前の版にも戻せる。"""
    for version in ("0.1.0", "0.1.1", "0.1.0"):
        assert work.migrate(version=version) == "ok"
    assert work.backups == []


@pytest.mark.parametrize(
    ("before", "after", "stop_at"),
    [
        ("0.9.0", "2.0.0", None),
        ("0.9.0", "3.0.0", "v2.x"),
        ("1.0.0", "3.4.5", None),
        ("1.999.999", "4.0.0-rc.1", "v3.x"),
        ("2.0.0", "10.0.0", "v4.x"),
    ],
)
def test_only_two_majors_can_be_skipped(work: Workspace, before: str, after: str, stop_at: str | None) -> None:
    """2 つ前のメジャーまでは直接更新でき、それより古ければ、先に入れる版を伝えて止まる。"""
    assert work.migrate(version=before) == "ok"
    result = work.migrate(work.folder("next", extra="CREATE TABLE added (x)"), after)
    added = work.query("select count(*) from sqlite_master where name = 'added'")[0][0]
    if stop_at is None:
        assert result == "ok" and added == 1
    else:
        assert stop_at in result and added == 0 and work.backups == []


def test_failure_leaves_data_and_no_backup(work: Workspace) -> None:
    """途中で失敗したら、すべて元に戻る。再起動を繰り返しても、控えは増えない。"""
    assert work.migrate() == "ok"
    broken = work.folder("broken", extra="CREATE TABLE half (x);--> statement-breakpoint\nINSERT INTO nothing SELECT 1")
    for _ in range(2):
        assert "nothing" in work.migrate(broken)
    assert work.query("select count(*) from sqlite_master where name = 'half'") == [(0,)]
    assert work.backups == []
    assert work.migrate() == "ok"


def test_backup_failure_stops_migration(work: Workspace) -> None:
    """控えを書けないときは、データの形を変えない。"""
    assert work.migrate() == "ok"
    (work.data / "backups").write_text("フォルダーを作れなくする")
    assert work.migrate(work.folder("next", extra="CREATE TABLE added (x)")) != "ok"
    assert work.query("select count(*) from sqlite_master where name = 'added'") == [(0,)]


def test_changed_history_is_rejected(work: Workspace) -> None:
    """適用済みの SQL が書き換えられていたら、どの形の DB か分からないので止まる。"""
    assert work.migrate(work.folder("before", extra="CREATE TABLE added (x)")) == "ok"
    assert "2 番目" in work.migrate(work.folder("after", extra="CREATE TABLE added (x) -- changed"))


def test_migration_created_earlier_is_applied(work: Workspace) -> None:
    """並行したブランチで先に作られた SQL も、後ろに足されていれば適用する。"""
    assert work.migrate() == "ok"
    late = work.folder("late", extra="CREATE TABLE late (x)", when=1)
    # 2 回目は、適用済みと分かって何もしない。
    assert [work.migrate(late), work.migrate(late)] == ["ok", "ok"]
    assert work.query("select count(*) from sqlite_master where name = 'late'") == [(1,)]


def test_referenced_table_can_be_rebuilt(work: Workspace) -> None:
    """ほかの表から参照される表も作り直せる。ただし、参照先がなくなるなら止める。"""
    assert work.migrate() == "ok"
    work.query("insert into users (id, login_name, login_key, password_hash, created_at) values (1, 'a', 'a', 'x', 1)")
    work.query("insert into conditions values (1, 1, '花粉症')")
    [(schema,)] = work.query("select sql from sqlite_master where name = 'users'")
    rebuild = ";--> statement-breakpoint\n".join(
        [
            schema.replace("CREATE TABLE `users`", "CREATE TABLE `__new_users`").replace('"users".', '"__new_users".'),
            "INSERT INTO `__new_users` SELECT * FROM `users`",
            "DROP TABLE `users`",
            "ALTER TABLE `__new_users` RENAME TO `users`",
        ]
    )
    losing = rebuild.replace("FROM `users`", "FROM `users` WHERE false")
    assert "参照先のない行が 1 件" in work.migrate(work.folder("losing", extra=losing))
    assert work.query("select login_name from users") == [("a",)]
    assert work.migrate(work.folder("rebuild", extra=rebuild)) == "ok"
    assert work.query("select login_name from users") == [("a",)]


def test_old_backups_are_removed(work: Workspace) -> None:
    """控えは新しい 3 つまで、30 日まで残す。書きかけの控えは必ず消す。控えではないファイルには触れない。"""
    directory = work.data / "backups"
    directory.mkdir(parents=True)

    def place(days: int) -> str:
        stamp = time.strftime("%Y%m%dT%H%M%S000Z", time.gmtime(clock.time() - days * 86400))
        (directory / f"medoteh-v0.1.0-{stamp}.sqlite").touch()
        return f"medoteh-v0.1.0-{stamp}.sqlite"

    names = [place(days) for days in (31, 29, 3, 2)]
    (directory / "my-copy.sqlite").touch()
    # 控えを書いている途中で、強制終了したときに残るもの。
    for name in ("partial.tmp", "partial.tmp-journal", "restoring.sqlite", "restoring.key"):
        (directory / name).touch()
    # 復元で置き換えた前のデータも、同じ期間だけ残す（ADR-0004）。
    replaced = [names[days].removeprefix("medoteh-v0.1.0-").removesuffix(".sqlite") for days in (0, 1)]
    for stamp in replaced:
        (directory / f"replaced-{stamp}").mkdir()
        (directory / f"replaced-{stamp}" / "medoteh.sqlite").touch()
    kept = {"my-copy.sqlite", f"replaced-{replaced[1]}"}
    script = "import('/app/src/server/db/backup.ts').then(m => m.pruneBackups('/work/data/backups'))"
    options = ["--network", "none", *AS_ME, *clock.container_arguments(), "-v", f"{work.root}:/work"]
    prune = ["run", "--rm", *options, work.image, "node", "-e", script]
    docker(*prune)
    assert {file.name for file in work.backups} == {*names[1:], *kept}
    names.append(place(1))
    docker(*prune)
    assert {file.name for file in work.backups} == {*names[2:], *kept}
