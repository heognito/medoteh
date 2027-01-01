"""バックアップと復元（ADR-0004）のテスト。"""

import gzip
import sqlite3
import subprocess
from collections.abc import Callable
from pathlib import Path

import pytest

from conftest import ADMIN, MEMBER_PASSWORD, Container, Server, connect, docker, log_in, set_up
from contract import Api
from data import totp
from test_admin_tool import run, tool
from test_migrations import Workspace, work

__all__ = ["tool", "work"]

# テストから HTTP でつなぐための設定。
BEHIND_PROXY = ("-e", "MEDOTEH_TLS=off", "-e", "MEDOTEH_TRUST_PROXY=true")


def back_up(tool: Path, container: Container) -> Path:
    """バックアップを取り、そのファイルを返す。"""
    folder = tool.parent / f"backup-{len(list(tool.parent.iterdir()))}"
    folder.mkdir()
    result = run(tool, container, "backup", str(folder))
    assert result.returncode == 0, result.stderr
    # 書きかけのファイルが残らない。
    [file] = folder.iterdir()
    assert str(file) in result.stdout and file.name.endswith(".sqlite.gz")
    return file


def open_backup(file: Path) -> sqlite3.Connection:
    """バックアップを、ふつうの道具だけで開く。"""
    connection = sqlite3.connect(":memory:")
    connection.deserialize(gzip.decompress(file.read_bytes()))
    return connection


def test_backup_of_running_server(server: Server, tool: Path) -> None:
    """動いたまま取れる。まだ WAL にしかない変更と鍵が入り、ほかの利用者は読めない。"""
    server.create("latest")
    file = back_up(tool, server.container)
    assert file.stat().st_mode & 0o777 == 0o600
    backup = open_backup(file)
    assert backup.execute("select count(*) from users where login_name = 'latest'").fetchone() == (1,)
    [(form, key)] = backup.execute("select format, secret_key from medoteh_backup").fetchall()
    assert form == 1 and key == server.container.read("/data/secret.key").strip()
    # 使っている DB に、鍵の表を足さない。
    assert not server.container.database_has("medoteh_backup") and not server.container.database_has(key)
    assert MEMBER_PASSWORD not in gzip.decompress(file.read_bytes()).decode(errors="ignore")


def test_backup_of_stopped_server(start_container: Callable[..., Container], tool: Path) -> None:
    """止まっていても取れる。"""
    container = start_container()
    docker("stop", container.id)
    assert open_backup(back_up(tool, container)).execute("select count(*) from users").fetchone() == (0,)


@pytest.mark.parametrize(
    "damage",
    [
        "fs.rmSync('/data/medoteh.sqlite')",
        "fs.writeFileSync('/data/medoteh.sqlite', Buffer.alloc(8192, 1), { flag: 'r+' })",
    ],
)
def test_broken_data_is_not_backed_up(start_container: Callable[..., Container], tool: Path, damage: str) -> None:
    """DB がないか壊れていたら失敗を知らせ、使えないバックアップを残さない。"""
    container = start_container()
    docker("exec", container.id, "node", "-e", damage)
    folder = tool.parent / "broken"
    folder.mkdir(exist_ok=True)
    result = run(tool, container, "backup", str(folder))
    assert result.returncode == 1 and "バックアップを取れない" in result.stderr
    assert list(folder.iterdir()) == []


def client(container: Container) -> Api:
    """今のポートにつなぐ。止めて起動し直すと、ポートの番号が変わる。"""
    return connect(f"http://{container.address(3000)}")


def restore(tool: Path, container: Container, file: Path) -> None:
    """バックアップに戻し、起動するまで待つ。"""
    result = run(tool, container, "restore", str(file))
    assert result.returncode == 0, result.stderr
    container.wait_until_healthy()


def write_backup(file: Path, database: Path, *, form: int = 1, key: str = "QUFB" * 10 + "QUE=") -> Path:
    """DB のファイルから、バックアップを手で作る。"""
    connection = sqlite3.connect(database)
    connection.execute("create table medoteh_backup (format integer, created_at integer, secret_key text)")
    connection.execute("insert into medoteh_backup values (?, 1, ?)", (form, key))
    connection.commit()
    file.write_bytes(gzip.compress(connection.serialize()))
    connection.close()
    return file


def list_data(container: Container) -> list[str]:
    """`/data` の中の、ファイルとフォルダーの一覧。"""
    return docker(
        "exec", container.id, "node", "-p", "fs.readdirSync('/data',{recursive:true}).join('\\n')"
    ).splitlines()


def test_move_to_another_server(server: Server, start_container: Callable[..., Container], tool: Path) -> None:
    """ファイル 1 つだけで、別のサーバーに引っ越せる。暗号化した 2 要素認証の鍵も、元の鍵で読める。"""
    api = server.member("mover")
    secret = api("post", "/account/totp").json()["secret"]
    assert api("put", "/account/totp", {"code": totp(secret, -1)}).status_code == 200
    file = back_up(tool, server.container)

    # 引っ越し先は、起動しただけで、管理者もいない。
    target = start_container(*BEHIND_PROXY)
    restore(tool, target, file)
    assert target.read("/data/secret.key") == server.container.read("/data/secret.key")
    assert log_in(client(target), "mover").status_code == 403
    assert log_in(client(target), "mover", code=totp(secret)).status_code == 204
    # 使う DB に、鍵を残さない。
    assert not target.database_has("medoteh_backup") and not target.database_has(
        target.read("/data/secret.key").strip()
    )


def test_restore_undoes_changes(start_container: Callable[..., Container], tool: Path) -> None:
    """バックアップの後の変更は消え、前のデータは残る。盗まれた端末がログイン中に戻らない（S-41）。"""
    server = set_up(start_container(*BEHIND_PROXY))
    stolen = server.member("before")
    file = back_up(tool, server.container)
    server.create("after")
    restore(tool, server.container, file)

    again = client(server.container)
    # 前の Cookie を、新しいポートで使ってみる。
    again.client.cookies.update(stolen.client.cookies)
    assert again("get", "/account/devices").status_code == 401
    admin = client(server.container)
    assert log_in(admin, ADMIN["loginName"], ADMIN["password"]).status_code == 204
    assert {one["loginName"] for one in admin("get", "/users").json()["users"]} == {"admin", "before"}

    [replaced] = [
        name for name in list_data(server.container) if name.startswith("backups/replaced-") and name.count("/") == 1
    ]
    script = """
      const [folder] = process.argv.slice(1), D = require("better-sqlite3");
      const names = new D(folder + "/medoteh.sqlite").prepare("select login_name from users").pluck().all();
      const mode = (file) => (fs.statSync(file).mode & 0o777).toString(8);
      [names.includes("after"), fs.existsSync(folder + "/secret.key"), mode(folder), mode("/data/medoteh.sqlite"), mode("/data/secret.key")].join()
    """
    found = docker("exec", server.container.id, "node", "-p", script, f"/data/{replaced}")
    assert found == "true,true,700,600,600"
    assert not any("restoring" in name for name in list_data(server.container))


def test_restore_after_damage(start_container: Callable[..., Container], tool: Path) -> None:
    """DB が壊れて起動しなくなっても、戻せる。"""
    server = set_up(start_container(*BEHIND_PROXY))
    file = back_up(tool, server.container)
    damage = "for (const name of ['', '-wal', '-shm']) fs.writeFileSync('/data/medoteh.sqlite' + name, 'broken')"
    docker("exec", server.container.id, "node", "-e", damage)
    docker("stop", server.container.id)
    restore(tool, server.container, file)
    assert log_in(client(server.container), ADMIN["loginName"], ADMIN["password"]).status_code == 204


def test_unusable_files_change_nothing(start_container: Callable[..., Container], tool: Path, work: Workspace) -> None:
    """壊れたもの、別のもの、新しすぎるものには戻さず、元のデータのまま動き続ける。"""
    # 何度も止めるとポートが変わるので、ほかのテストとは分ける。
    server = set_up(start_container(*BEHIND_PROXY))
    good = back_up(tool, server.container).read_bytes()
    folder = tool.parent
    flipped = bytearray(good)
    flipped[len(flipped) // 2] ^= 1
    (folder / "empty").write_bytes(b"")
    (folder / "cut").write_bytes(good[:-100])
    (folder / "flipped").write_bytes(flipped)
    (folder / "text").write_bytes(gzip.compress(b"not a database"))
    assert work.migrate() == "ok"
    (folder / "plain").write_bytes(gzip.compress((work.data / "medoteh.sqlite").read_bytes()))
    write_backup(folder / "newer-format", work.data / "medoteh.sqlite", form=2)
    work.query("drop table medoteh_backup")
    assert work.migrate(work.folder("future", extra="CREATE TABLE future (x)"), "0.2.0") == "ok"
    write_backup(folder / "newer-data", work.data / "medoteh.sqlite")

    reasons = {
        "empty": "壊れている",
        "cut": "壊れている",
        "flipped": "壊れている",
        "text": "壊れている",
        "plain": "medoteh のバックアップではない",
        "newer-format": "新しい版",
        "newer-data": "新しい版",
    }
    before = list_data(server.container)
    for name, reason in reasons.items():
        result = run(tool, server.container, "restore", str(folder / name))
        assert result.returncode == 1 and reason in result.stderr, (name, result.stderr)
        if name == "empty":
            # 動いていたものは、元のデータで動かし直す。止まっていたものは、勝手に動かさない。
            server.container.wait_until_healthy()
            docker("stop", server.container.id)
        assert docker("inspect", "-f", "{{.State.Status}}", server.container.id) == "exited", name
    docker("start", server.container.id)
    server.container.wait_until_healthy()
    assert set(list_data(server.container)) >= {name for name in before if not name.endswith(("-wal", "-shm"))}
    assert not any("backups" in name for name in list_data(server.container))
    admin = client(server.container)
    assert log_in(admin, ADMIN["loginName"], ADMIN["password"]).status_code == 204


def test_old_backup_is_upgraded(start_container: Callable[..., Container], tool: Path, work: Workspace) -> None:
    """前の版で取ったバックアップは、戻した後の起動で、今の形に更新される。"""
    assert work.migrate() == "ok"
    work.query("insert into users (id, login_name, login_key, password_hash, created_at) values (1, 'a', 'a', 'x', 1)")
    # データの形が変わった次の版の代わりに、SQL を 1 つ足したイメージとして動かす。
    work.folder("next", extra="CREATE TABLE added (x)")
    container = start_container(*BEHIND_PROXY, "-v", f"{work.root / 'next'}:/app/drizzle:ro")
    restore(tool, container, write_backup(tool.parent / "old", work.data / "medoteh.sqlite"))
    assert client(container)("get", "/session").json()["state"] != "setup"
    assert any(name.startswith("backups/medoteh-v0.1.0-") for name in list_data(container))


def test_provided_key_must_match(
    start_container: Callable[..., Container], tool: Path, tmp_path: Path, server: Server
) -> None:
    """管理者が指定した鍵は書き換えない。違う鍵なら、読めない秘密情報を作らないように断る。"""
    file = back_up(tool, server.container)
    key = tmp_path / "key"
    key.write_text("QUFB" * 10 + "QUE=")
    key.chmod(0o644)
    tmp_path.chmod(0o755)
    given = ("-v", f"{key}:/run/key:ro", "-e", "MEDOTEH_SECRET_KEY_FILE=/run/key")
    container = start_container(*BEHIND_PROXY, *given)
    result = run(tool, container, "restore", str(file))
    assert result.returncode == 1 and "鍵が、バックアップの鍵と違う" in result.stderr
    container.wait_until_healthy()
    assert client(container)("get", "/session").json()["state"] == "setup"

    # 指定した鍵もバックアップに入るので、そのまま同じサーバーに戻せる。
    own = back_up(tool, container)
    assert open_backup(own).execute("select secret_key from medoteh_backup").fetchone() == (key.read_text(),)
    restore(tool, container, own)
    assert "secret.key" not in list_data(container)


def test_restore_never_runs_beside_the_app(server: Server, tool: Path, image: str) -> None:
    """動いているアプリの下で、データを入れ替えない。止めると消えるコンテナも、止めずに断る。"""
    direct = subprocess.run(
        ["docker", "exec", server.container.id, "node", "src/server/cli/restore.ts"], capture_output=True, text=True
    )
    assert direct.returncode == 1 and "動いている" in direct.stderr
    file = back_up(tool, server.container)
    vanishing = Container(docker("run", "-d", "--rm", "--network", "none", image))
    try:
        result = run(tool, vanishing, "restore", str(file))
        assert result.returncode == 1 and "--rm" in result.stderr
        assert docker("inspect", "-f", "{{.State.Status}}", vanishing.id) == "running"
    finally:
        docker("rm", "-f", "-v", vanishing.id)
    assert run(tool, server.container, "restore", "missing-file").returncode == 1
    assert run(tool, server.container, "restore").returncode == 2
