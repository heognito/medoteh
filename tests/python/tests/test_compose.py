"""導入の手順で使う 2 つの compose のファイルと、設定の一覧のテスト。"""

import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import uuid
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest

from conftest import HOST_NETWORK, docker
from contract import ROOT

GUIDES = ROOT / "docs/operations"

type Compose = Callable[..., subprocess.CompletedProcess[str]]


def blocks(guide: str, language: str) -> list[str]:
    """手順書に書かれた、指定した言語のコードを、字下げを除いて返す。"""
    text = (GUIDES / guide).read_text()
    found = re.findall(rf"^( *)```{language}\n(.*?)^ *```$", text, re.DOTALL | re.MULTILINE)
    return [re.sub(rf"^{indent}", "", body, flags=re.MULTILINE) for indent, body in found]


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    """compose のファイルだけを写した、利用者のフォルダー。"""
    for name in ("compose.yaml", "compose.build.yaml"):
        shutil.copy(ROOT / name, tmp_path)
    return tmp_path


@pytest.fixture(params=["compose.yaml", "compose.build.yaml"])
def base(request: pytest.FixtureRequest) -> str:
    """公開されたイメージを使うファイルと、自分で作るファイル。どちらでも同じように動くことを確かめる。"""
    return request.param


@pytest.fixture
def compose(folder: Path, base: str, image: str) -> Iterator[Compose]:
    """今あるコンテナやイメージと重ならない名前で、docker compose を動かす関数を渡す。"""
    project = f"medoteh-test-{uuid.uuid4().hex[:8]}"
    # 手元の環境変数を渡すと、利用者の .env と違う結果になる。
    env = {name: value for name, value in os.environ.items() if not name.startswith("MEDOTEH_")}
    # フォルダーを読み書きできるように、テストと同じ利用者で動かす。
    user = f"{os.getuid()}:{os.getgid()}"
    service = {"image": image, "container_name": project, "user": user}
    (folder / "test.yaml").write_text(json.dumps({"services": {"medoteh": service}}))

    def run(*args: str, files: tuple[str, ...] = ()) -> subprocess.CompletedProcess[str]:
        names = [item for name in (base, *files, "test.yaml") for item in ("-f", name)]
        command = ["docker", "compose", "-p", project, *names, *args]
        return subprocess.run(command, cwd=folder, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True)

    yield run
    run("down", "--volumes")


@pytest.mark.skipif(HOST_NETWORK, reason="compose のファイルはコンテナ用のネットワークを使う")
def test_starts_as_the_guide_says(folder: Path, compose: Compose) -> None:
    """手順どおりに起動でき、守りの設定がすべて効いている（S-19）。"""
    (folder / ".env").write_text("MEDOTEH_TLS_HOSTS=192.0.2.10,medoteh.test\nMEDOTEH_PORT=127.0.0.1:0\n")

    # データのフォルダーを作り忘れたら、root のものを勝手に作らずに止まる。
    assert compose("up", "-d", "--no-build").returncode != 0
    assert not (folder / "medoteh-data").exists()

    (folder / "medoteh-data").mkdir(mode=0o700)
    started = compose("up", "-d", "--no-build", "--wait")
    assert started.returncode == 0, started.stderr

    container = compose("ps", "-q").stdout.strip()
    host: dict[str, Any] = json.loads(docker("inspect", container))[0]["HostConfig"]
    assert host["ReadonlyRootfs"] and host["CapDrop"] == ["ALL"] and not host["CapAdd"] and not host["Privileged"]
    assert host["SecurityOpt"] == ["no-new-privileges"]
    assert host["RestartPolicy"]["Name"] == "unless-stopped"
    assert host["LogConfig"]["Config"] == {"max-size": "10m", "max-file": "5"}
    # 平文の 3000 番は、外に出さない。
    assert list(host["PortBindings"]) == ["3443/tcp"]
    assert (folder / "medoteh-data/medoteh.sqlite").exists()

    # 手順書の命令で、端末に登録する証明書だけを取り出す。鍵は出さない。
    (command,) = [line for block in blocks("install.md", "bash") for line in block.splitlines() if ".cert" in line]
    code = re.search(r'node -p "([^"]+)"', command)
    assert code
    certificate = docker("exec", container, "node", "-p", code[1])
    assert "BEGIN CERTIFICATE" in certificate and "PRIVATE" not in certificate
    # 登録すると、.env に書いた名前で、警告なしにつながる。
    name, port = compose("port", "medoteh", "3443").stdout.strip().rsplit(":", 1)
    context = ssl.create_default_context(cadata=certificate)
    with socket.create_connection((name, int(port)), timeout=10) as raw:
        context.wrap_socket(raw, server_hostname="medoteh.test").close()


def test_which_image_is_used(folder: Path) -> None:
    """公開されたイメージの版を選べ、自分で作るときは、公開されたイメージの名前を使わない。"""

    def service(settings: str) -> dict[str, Any]:
        # .env に書いた COMPOSE_FILE だけで、使うファイルが決まることも確かめる。
        (folder / ".env").write_text(settings)
        env = {name: value for name, value in os.environ.items() if not name.startswith(("MEDOTEH_", "COMPOSE_"))}
        command = ["docker", "compose", "config", "--format", "json"]
        result = subprocess.run(command, cwd=folder, env=env, capture_output=True, text=True, check=True)
        return json.loads(result.stdout)["services"]["medoteh"]

    published = service("")
    assert published["image"] == "ghcr.io/heognito/medoteh:latest" and "build" not in published
    assert service("MEDOTEH_VERSION=1.2.3\n")["image"] == "ghcr.io/heognito/medoteh:1.2.3"

    built = service("COMPOSE_FILE=compose.build.yaml\n")
    assert built["image"] == "medoteh" and built["build"]["dockerfile"] == "docker/Dockerfile"
    # 違うのはイメージの出所だけで、守りの設定は同じにする。
    different = {"image", "build", "environment"}
    assert {k: v for k, v in built.items() if k not in different} == {
        k: v for k, v in published.items() if k not in different
    }


def test_overrides_in_the_guides(folder: Path, compose: Compose) -> None:
    """手順書の compose.override.yaml の例を重ねられ、プロキシを使うときは medoteh のポートを開けない。"""
    examples = blocks("install.md", "yaml") + blocks("settings.md", "yaml")
    assert len(examples) == 3
    behind_proxy = 0
    for example in examples:
        (folder / "compose.override.yaml").write_text(example)
        result = compose("config", "--format", "json", files=("compose.override.yaml",))
        assert result.returncode == 0, result.stderr
        service = json.loads(result.stdout)["services"]["medoteh"]
        assert service["read_only"] and service["cap_drop"] == ["ALL"]
        assert "/data" in [volume["target"] for volume in service["volumes"]]
        settings = service.get("environment") or {}
        if settings.get("MEDOTEH_TRUST_PROXY") == "true":
            behind_proxy += 1
            assert settings["MEDOTEH_TLS"] == "off" and not service.get("ports")
        else:
            assert len(service["ports"]) == 1
    assert behind_proxy == 1


def test_every_setting_is_explained() -> None:
    """サーバーと道具が読む環境変数と、見本に書いたものは、すべて設定の一覧にある。"""
    explained = set(re.findall(r"MEDOTEH_[A-Z_]+", (GUIDES / "settings.md").read_text()))
    known = set(re.findall(r"^    (MEDOTEH_[A-Z_]+):", (ROOT / "src/server/config.ts").read_text(), re.MULTILINE))
    assert len(known) >= 11
    tool = set(re.findall(r"\$\{(MEDOTEH_[A-Z_]+)", (ROOT / "docker/medoteh-admin").read_text()))
    sample = set(re.findall(r"^#?(MEDOTEH_[A-Z_]+)=", (ROOT / ".env.example").read_text(), re.MULTILINE))
    in_compose = set(re.findall(r"\$\{(MEDOTEH_[A-Z_]+)", (ROOT / "compose.yaml").read_text()))
    assert in_compose == {"MEDOTEH_PORT", "MEDOTEH_VERSION"}
    assert explained == known | tool | in_compose
    assert sample <= known | in_compose
