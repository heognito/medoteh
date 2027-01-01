"""本物のコンテナを起動する fixture。"""

import json
import os
import re
import socket
import ssl
import subprocess
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from itertools import count
from pathlib import Path
from threading import Lock
from typing import Any

import httpx
import pytest

import clock
from certificates import issue
from contract import ROOT, Api
from smtp import FakeSmtp, start_smtp

# ホストのネットワークを直接使う。Docker がコンテナ用のネットワークを作れない環境のためにある。
HOST_NETWORK = os.environ.get("MEDOTEH_TEST_HOST_NETWORK") == "1"

# 手順書で勧めている起動の設定（S-19）。この設定で動くことも、一緒に確かめる。
HARDENED = ["--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"]


def pytest_configure(config: pytest.Config) -> None:
    """テストするイメージを、並列に動かす前に 1 回だけ作る。

    `MEDOTEH_TEST_IMAGE` があれば、配布する予定のイメージをそのまま使う。環境変数は、並列に動く側にも引き継がれる。
    """
    if hasattr(config, "workerinput") or "MEDOTEH_TEST_IMAGE" in os.environ:
        return
    network = ["--network", "host"] if HOST_NETWORK else []
    command = ["docker", "build", "-q", *network, "-f", "docker/Dockerfile", "-t", "medoteh:test", "."]
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True)
    if result.returncode != 0:
        pytest.exit(f"イメージを作れない:\n{result.stdout[-3000:]}{result.stderr[-3000:]}", returncode=1)
    os.environ["MEDOTEH_TEST_IMAGE"] = "medoteh:test"


def pytest_generate_tests(metafunc: pytest.Metafunc) -> None:
    """`TIMES` を書いたファイルのテストを、そのすべての時刻で動かす。"""
    times = getattr(metafunc.module, "TIMES", None)
    if times:
        times = clock.chosen_times() or times
        metafunc.parametrize("fixed_clock", times.values(), ids=times.keys(), indirect=True, scope="module")


@pytest.hookimpl(tryfirst=True)
def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """同じファイルと時刻のテストを、同じ順で 1 か所で動かす。1 つのサーバーを共有するためである。"""
    for item in items:
        callspec = getattr(item, "callspec", None)
        at = callspec.params.get("fixed_clock") if callspec else None
        item.add_marker(pytest.mark.xdist_group(f"{item.path.stem}-{at:%Y%m%dT%H%M}" if at else item.path.stem))


@pytest.fixture(scope="module", autouse=True)
def fixed_clock(request: pytest.FixtureRequest) -> Iterator[None]:
    """ファイルのテストを、いつも同じ時刻に始める。本物の時刻が要るファイルは、`REAL_CLOCK = True` と書く。"""
    usual = next(iter((clock.chosen_times() or {"": clock.USUAL}).values()))
    is_real = getattr(request.module, "REAL_CLOCK", False)
    clock.start_at(None if is_real else getattr(request, "param", usual))
    yield
    clock.start_at(None)


DAY_MS = 24 * 60 * 60 * 1000


def ago(**spans: int) -> int:
    """今より前の時点を、DB と同じ UNIX ミリ秒で返す。"""
    return int(clock.time() * 1000) - spans.get("days", 0) * DAY_MS - spans.get("minutes", 0) * 60_000


HELPER = Path(__file__).with_name("helper.mjs").read_text()

# コンテナの ID ごとの、中で動かし続けている Node.js。
_helpers: dict[str, subprocess.Popen[str]] = {}
_helpers_lock = Lock()

# 消し終わるのを待っていないコンテナ。
_removals: list[subprocess.Popen[bytes]] = []


def close_helper(container_id: str) -> None:
    """コンテナの中で動かし続けている Node.js を終わらせる。"""
    with _helpers_lock:
        helper = _helpers.pop(container_id, None)
        if helper:
            helper.communicate()


def pytest_sessionfinish() -> None:
    """裏で始めた後片付けが終わるまで待つ。コンテナとボリュームを残さないためである。"""
    for removal in _removals:
        removal.wait()


def docker(*args: str) -> str:
    """docker コマンドを実行し、標準出力を返す。

    Raises:
        subprocess.CalledProcessError: コマンドが失敗したとき。
    """
    if args[0] in ("stop", "kill", "restart"):
        close_helper(args[-1])
    result = subprocess.run(["docker", *args], check=True, stdout=subprocess.PIPE, text=True)
    return result.stdout.strip()


@dataclass(frozen=True)
class Container:
    """起動したコンテナ。"""

    id: str
    # ホストのネットワークを使うときに、コンテナの番号の代わりに使う番号。
    host_ports: dict[int, int] = field(default_factory=dict)

    def call(self, code: str, *args: Any) -> Any:
        """コンテナの中の Node.js で `code` を動かし、返した値を受け取る。使えるものは `helper.mjs` に書く。

        Raises:
            AssertionError: 処理が例外を投げたとき。
        """
        with _helpers_lock:
            helper = _helpers.get(self.id)
            if helper is None:
                command = ["docker", "exec", "-i", self.id, "node", "--input-type=module", "-e", HELPER]
                helper = _helpers[self.id] = subprocess.Popen(
                    command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True
                )
            assert helper.stdin and helper.stdout
            helper.stdin.write(json.dumps({"code": code, "args": args}) + "\n")
            helper.stdin.flush()
            answers = (line for line in helper.stdout if line.startswith("ANSWER "))
            line = next(answers, None)
            assert line, "コンテナの中の Node.js が、返事をせずに終わった"
        answer = json.loads(line.removeprefix("ANSWER "))
        assert "error" not in answer, answer["error"]
        return answer["result"]

    def sql(self, statement: str, *values: Any) -> None:
        """コンテナの中から DB を書き換える。時間がたった状態を作るときにだけ使う。"""
        code = "const d=open(); d.pragma('foreign_keys=ON'); d.prepare(args[0]).run(...args[1])"
        self.call(code, statement, values)

    def read(self, path: str) -> str:
        """コンテナの中のファイルを読む。イメージにシェルや cat は入っていない（ADR-0006）。"""
        return docker("exec", self.id, "node", "-p", "fs.readFileSync(process.argv[1], 'utf8')", path)

    def database_has(self, value: str) -> bool:
        """DB のファイルに、値がそのままの形で入っているかを調べる。"""
        script = (
            "const names=fs.readdirSync('/data').filter((name)=>name.startsWith('medoteh.sqlite'));"
            "if(!names.length)throw new Error('DB がない');"
            "names.some((name)=>fs.readFileSync('/data/'+name).includes(process.argv[1]))"
        )
        return docker("exec", self.id, "node", "-p", script, value) == "true"

    def address(self, port: int) -> str:
        """コンテナのポートに対応する、ホスト側の `127.0.0.1:番号` を返す。"""
        if self.host_ports:
            return f"127.0.0.1:{self.host_ports[port]}"
        return docker("port", self.id, str(port)).splitlines()[0]

    def wait_until_healthy(self, timeout: float = 40) -> None:
        """API が応答するまで待つ。Docker のヘルスチェックは 1 秒ごとなので、待たずに直接たずねる。

        Raises:
            AssertionError: 途中で止まったか、時間内に応答しなかったとき。
        """
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            # 続けて何度かたずねてから、止まっていないかを調べる。調べるほうが遅いためである。
            if docker("inspect", "-f", "{{.State.Running}}", self.id) != "true":
                break
            # HTTPS が有効なら、コンテナの外からの HTTP には応答しない。
            urls = [f"http://{self.address(3000)}", f"https://{self.address(3443)}"]
            for url in urls * 10:
                try:
                    if httpx.get(f"{url}/api/v1/health", timeout=5, verify=False).status_code == 200:
                        return
                except httpx.TransportError:
                    pass
                time.sleep(0.05)
        logs = subprocess.run(["docker", "logs", self.id], capture_output=True, text=True)
        raise AssertionError(f"コンテナが起動しない:\n{logs.stdout}{logs.stderr}")


def free_port() -> int:
    """今使われていないポート番号を返す。"""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def host_address() -> str:
    """コンテナから見た、このコンピューターのアドレス。"""
    if not HOST_NETWORK:
        return "host-gateway"
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        # 実際には送らず、外へ出るときに使うアドレスだけを調べる。
        probe.connect(("192.0.2.1", 9))
        return probe.getsockname()[0]


@pytest.fixture(scope="session")
def image() -> str:
    """テストするイメージの名前。"""
    return os.environ["MEDOTEH_TEST_IMAGE"]


@pytest.fixture(scope="module")
def start_container(image: str, fixed_clock: None) -> Iterator[Callable[..., Container]]:
    """`docker run` の追加の引数を受け取り、コンテナを起動する関数を渡す。

    データは匿名ボリュームに置き、テストの後でコンテナと一緒に消す。起動に時間がかかるので、
    同じファイルのテストでは、同じコンテナを使い回してよい。
    """
    started: list[str] = []

    def start(*args: str) -> Container:
        host_ports: dict[int, int] = {}
        if HOST_NETWORK:
            host_ports = {3000: free_port(), 3443: free_port()}
            network = ["--network", "host", "-e", f"MEDOTEH_HTTP_PORT={host_ports[3000]}"]
            network += ["-e", f"MEDOTEH_HTTPS_PORT={host_ports[3443]}"]
        else:
            network = ["-p", "127.0.0.1::3000", "-p", "127.0.0.1::3443"]
        container = Container(
            docker("run", "-d", *HARDENED, *network, *clock.container_arguments(), *args, image), host_ports
        )
        started.append(container.id)
        container.wait_until_healthy()
        return container

    yield start
    for container_id in started:
        close_helper(container_id)
        # 消えるのを待たずに、次のファイルへ進む。
        _removals.append(subprocess.Popen(["docker", "rm", "-f", "-v", container_id], stdout=subprocess.DEVNULL))


ADMIN = {"loginName": "admin", "password": "correct horse battery"}
MEMBER_PASSWORD = "quiet river morning"
INITIAL_PASSWORD = "given by someone else"

_addresses = count(1)


@dataclass(frozen=True)
class Server:
    """初期設定が済んだサーバー。リバースプロキシの後ろにあるものとして動かす。"""

    url: str
    container: Container
    admin: Api

    def connect(self) -> Api:
        """ログインしていない、新しいクライアントを作る。接続元の制限が混ざらないよう、IP アドレスも変える。"""
        return connect(self.url)

    def create(self, login_name: str) -> int:
        """アカウントを作り、ID を返す。"""
        account = {"loginName": login_name, "password": INITIAL_PASSWORD}
        assert self.admin("post", "/users", account).status_code == 204
        return self.id_of(login_name)

    def id_of(self, login_name: str) -> int:
        """ログイン名から ID を調べる。"""
        return self.find(login_name)["id"]

    def find(self, login_name: str) -> dict[str, Any]:
        """管理者の一覧から、アカウントを 1 つ探す。"""
        users = self.admin("get", "/users").json()["users"]
        return next(user for user in users if user["loginName"] == login_name)

    def member(self, login_name: str) -> Api:
        """アカウントを作り、本人がパスワードを決め終えたクライアントを返す。"""
        self.create(login_name)
        api = self.connect()
        assert log_in(api, login_name, INITIAL_PASSWORD).status_code == 204
        change = {"currentPassword": INITIAL_PASSWORD, "newPassword": MEMBER_PASSWORD}
        assert api("put", "/account/password", change).status_code == 204
        return api


def connect(url: str) -> Api:
    """新しいクライアントを作る。"""
    headers = {"origin": url, "x-forwarded-for": f"198.51.{next(_addresses) // 250}.{next(_addresses) % 250}"}
    return Api(httpx.Client(base_url=url, headers=headers, timeout=20))


def log_in(api: Api, login_name: str, password: str = MEMBER_PASSWORD, code: str | None = None) -> httpx.Response:
    """ログインする。"""
    body = {"loginName": login_name, "password": password}
    return api("post", "/session", body if code is None else {**body, "code": code})


def read_setup_code(container: Container) -> str:
    """管理者を作るためのコードを、コンテナのログから読む。"""
    match = re.search(r"コード: (\w+)", docker("logs", container.id))
    assert match
    return match[1]


def set_up(container: Container) -> Server:
    """管理者を作り、そのサーバーを返す。"""
    url = f"http://{container.address(3000)}"
    server = Server(url, container, connect(url))
    assert server.admin("get", "/session").json() == {"state": "setup", "user": None, "version": None}
    setup = {"code": read_setup_code(container), **ADMIN}
    assert server.admin("post", "/setup", {**setup, "code": "wrong"}).status_code == 403
    assert server.admin("post", "/setup", setup).status_code == 204
    return server


@pytest.fixture(scope="module")
def server(start_container: Callable[..., Container]) -> Server:
    """管理者を作り終えたサーバー。ファイルごとに 1 つだけ起動する。"""
    return set_up(start_container("-e", "MEDOTEH_TLS=off", "-e", "MEDOTEH_TRUST_PROXY=true"))


@pytest.fixture(scope="module")
def smtp_certificates(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """`mail.test` の証明書と、それを発行した認証局を置いたフォルダー。"""
    folder = tmp_path_factory.mktemp("smtp")
    authority = issue("Test CA", ca=True)
    leaf = issue("mail.test", authority)
    (folder / "ca.pem").write_bytes(authority.pem)
    (folder / "leaf.pem").write_bytes(leaf.pem + leaf.key_bytes())
    for file in (folder, *folder.iterdir()):
        file.chmod(0o755)
    return folder


@pytest.fixture(scope="module")
def smtp_context(smtp_certificates: Path) -> ssl.SSLContext:
    """偽のメールサーバーが使う証明書。"""
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(smtp_certificates / "leaf.pem")
    return context


@pytest.fixture(scope="module")
def running_smtp(smtp_context: ssl.SSLContext) -> FakeSmtp:
    """つないだ後で暗号化する、偽のメールサーバー。"""
    return start_smtp(smtp_context)


@pytest.fixture
def smtp(running_smtp: FakeSmtp) -> FakeSmtp:
    """前のテストの状態を消した、偽のメールサーバー。"""
    running_smtp.reset()
    return running_smtp


@pytest.fixture(scope="module")
def smtp_arguments(smtp_certificates: Path) -> list[str]:
    """偽のメールサーバーに名前を付け、その認証局を信用させる引数。`other.test` は、証明書と違う名前とする。"""
    found = {"mail.test": host_address(), "other.test": host_address(), "loop.test": "127.0.0.1"}
    hosts = [arg for name, address in found.items() for arg in ("--add-host", f"{name}:{address}")]
    trust = ["-v", f"{smtp_certificates}:/trust:ro", "-e", "NODE_EXTRA_CA_CERTS=/trust/ca.pem"]
    return ["-e", "MEDOTEH_TLS=off", "-e", "MEDOTEH_TRUST_PROXY=true", *trust, *hosts]


@pytest.fixture(scope="module")
def mail_server(start_container: Callable[..., Container], smtp_arguments: list[str]) -> Server:
    """偽のメールサーバーに届く、サーバー。テストが時刻を決めて定期処理を動かすので、自動では動かさない。"""
    return set_up(start_container(*smtp_arguments, "-e", "MEDOTEH_TICK_INTERVAL_SECONDS=3600"))
