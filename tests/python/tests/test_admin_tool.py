"""シェルのないイメージと、サーバーの上で使う保守の道具（docker/medoteh-admin）のテスト。"""

import os
import re
import subprocess
import time
from collections.abc import Callable
from pathlib import Path

import pytest

from conftest import Container, Server, docker


@pytest.fixture(scope="module")
def tool(server: Server, tmp_path_factory: pytest.TempPathFactory) -> Path:
    """説明どおりに、コンテナから道具を取り出す。"""
    path = tmp_path_factory.mktemp("admin") / "medoteh-admin"
    docker("cp", f"{server.container.id}:/app/medoteh-admin", str(path))
    return path


def run(tool: Path, container: Container, *args: str) -> subprocess.CompletedProcess[str]:
    """道具を、取り出した場所で動かす。"""
    env = {**os.environ, "MEDOTEH_CONTAINER": container.id}
    return subprocess.run(
        [str(tool), *args], cwd=tool.parent, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True
    )


def test_image_has_no_tools(server: Server) -> None:
    """侵入されたときに使われる道具を、イメージに入れない（ADR-0006）。"""
    script = """
      const found = [];
      for (const folder of ["/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/local/bin", "/usr/local/sbin"])
        if (fs.existsSync(folder)) found.push(...fs.readdirSync(folder));
      found.join()
    """
    assert docker("exec", server.container.id, "node", "-p", script) == "node"
    # root 以外で動き、データのフォルダーは本人しか開けない。
    script = "[process.getuid(), process.getgid(), (fs.statSync('/data').mode & 0o777).toString(8)].join()"
    assert docker("exec", server.container.id, "node", "-p", script) == "1000,1000,700"


def test_status_and_logs(server: Server, tool: Path) -> None:
    """状態とログを見られ、保存したログは本人だけが読める。"""
    # イメージに書いたヘルスチェックが通ることも、ここで確かめる。
    deadline = time.monotonic() + 40
    while docker("inspect", "-f", "{{.State.Health.Status}}", server.container.id) != "healthy":
        assert time.monotonic() < deadline, "ヘルスチェックが通らない"
        time.sleep(0.2)
    status = run(tool, server.container, "status")
    assert status.returncode == 0, status.stderr
    assert "状態: running（healthy）" in status.stdout and re.search(r"データ: [\d.]+ MB（空き", status.stdout)
    assert "HTTP" in run(tool, server.container, "logs", "--tail", "100").stdout

    saved = run(tool, server.container, "save-logs")
    file = tool.parent / saved.stdout.split(" ")[0]
    assert "HTTP" in file.read_text() and file.stat().st_mode & 0o777 == 0o600


def test_unlock(server: Server, tool: Path) -> None:
    """停止したアカウントを戻す。いない人の名前では失敗する。"""
    server.create("stuck")
    server.container.sql("UPDATE users SET failed_logins = 10 WHERE login_name = ?", "stuck")
    assert run(tool, server.container, "unlock", "stuck").returncode == 0
    assert run(tool, server.container, "unlock", "nobody").returncode == 1
    assert run(tool, server.container, "unlock").returncode == 2


def test_shell(server: Server, tool: Path) -> None:
    """一時的なコンテナから、データとアプリのファイルを調べられる。普段の形では、何も変えられない。"""
    script = "id -u; ls /data; cat /proc/1/root/app/package.json; touch /data/x || echo read-only"
    result = run(tool, server.container, "shell", "bash", "-c", script)
    assert result.returncode == 0, result.stderr
    assert result.stdout.startswith("1000\n") and "medoteh.sqlite" in result.stdout
    assert '"name": "medoteh"' in result.stdout and result.stdout.endswith("read-only\n")
    assert run(tool, server.container, "root-shell", "sh", "-c", "touch /data/x && rm /data/x && id -u").stdout == "0\n"


def test_stopped_container(start_container: Callable[..., Container], tool: Path) -> None:
    """起動しなくなっても、状態、ログ、データを調べられる。"""
    container = start_container()
    docker("stop", container.id)
    assert "状態: exited" in run(tool, container, "status").stdout
    assert run(tool, container, "logs").returncode == 0
    result = run(tool, container, "shell", "ls", "/data")
    assert "medoteh.sqlite" in result.stdout, result.stderr
    assert run(tool, container, "restart").returncode == 0
    container.wait_until_healthy()


def test_help(server: Server, tool: Path) -> None:
    """操作を間違えたら、使い方を出して失敗する。"""
    assert "使い方" in run(tool, server.container).stdout
    wrong = run(tool, server.container, "typo")
    assert wrong.returncode == 2 and "使い方" in wrong.stderr
