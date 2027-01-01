"""起動、待ち受け、通信の守りのテスト。"""

import re
import socket
import ssl
import time
from collections.abc import Callable

import httpx
import pytest

from conftest import ADMIN, Container, Server, connect, docker, read_setup_code
from contract import assert_matches_contract

HEALTH = "/api/v1/health"


def split(address: str) -> tuple[str, int]:
    """`ホスト:番号` を分ける。"""
    host, port = address.split(":")
    return host, int(port)


def test_direct_exposure(start_container: Callable[..., Container]) -> None:
    """初期値では HTTPS だけを外に出す。再起動しても証明書は変わらない。"""
    container = start_container("-e", "MEDOTEH_TLS_HOSTS=medoteh.test,192.0.2.10")
    address = container.address(3443)
    certificate = ssl.get_server_certificate(split(address))
    # 端末に登録したときと同じ条件にするため、この証明書だけを信頼し、名前も検証する。
    context = ssl.create_default_context(cadata=certificate)
    response = httpx.get(f"https://{address}{HEALTH}", verify=context)
    assert response.status_code == 200
    assert_matches_contract(response, "get", HEALTH)
    for name in ("medoteh.test", "192.0.2.10"):
        with socket.create_connection(split(address)) as raw:
            context.wrap_socket(raw, server_hostname=name).close()

    # 平文の HTTP は、コンテナの中のループバックだけで待ち受ける（S-14）。/proc の 0100007F は 127.0.0.1 を表す。
    port = container.host_ports.get(3000, 3000)
    listening = container.read("/proc/net/tcp") + container.read("/proc/net/tcp6")
    owners = re.findall(rf"\d+: ([0-9A-F]+):{port:04X} [0-9A-F]+:0000 0A", listening)
    assert owners == ["0100007F"]

    # 直接つながる HTTPS では、転送のヘッダーを偽っても信用しない（S-04）。
    origin = {"origin": "https://evil.test", "x-forwarded-host": "evil.test"}
    for headers in ({"origin": "https://evil.test"}, origin, {}):
        response = httpx.post(f"https://{address}/api/v1/session", json=ADMIN, headers=headers, verify=context)
        assert response.json() == {"error": {"code": "bad_origin"}}

    docker("restart", container.id)
    container.wait_until_healthy()
    # Docker がポートを自動で選ぶときは、再起動すると番号が変わる。
    assert ssl.get_server_certificate(split(container.address(3443))) == certificate


def test_container_stops_gracefully(start_container: Callable[..., Container]) -> None:
    """TLS を止めると HTTPS で待ち受けず、SIGTERM で正常に終わる。"""
    container = start_container("-e", "MEDOTEH_TLS=off")
    assert "HTTPS で" not in docker("logs", container.id)
    docker("stop", container.id)
    assert docker("inspect", "-f", "{{.State.ExitCode}}", container.id) == "0"


def test_security_headers(server: Server) -> None:
    """画面と API に、守りのヘッダーを付ける（S-03）。"""
    pages = [httpx.get(f"{server.url}{path}") for path in ("/", "/", "/prescriptions", "/no-such-page")]
    nonces = set()
    for page in pages:
        policy = page.headers["content-security-policy"]
        assert "default-src 'none'" in policy and "frame-ancestors 'none'" in policy
        # QR を読む WebAssembly だけを許し、文字列をスクリプトとして動かすことは許さない。
        assert "unsafe" not in policy.replace("'wasm-unsafe-eval'", "")
        [nonce] = re.findall(r"script-src [^;]*'nonce-([^']+)'", policy)
        nonces.add(nonce)
        scripts = re.findall(r"<script\b[^>]*>", page.text)
        assert scripts and all(f'nonce="{nonce}"' in script for script in scripts)
    assert len(nonces) == len(pages)
    for path in ("/", HEALTH):
        headers = httpx.get(f"{server.url}{path}").headers
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["referrer-policy"] == "same-origin"
        assert "camera=(self)" in headers["permissions-policy"]
        assert "x-powered-by" not in headers
    assert "default-src 'none'" in httpx.get(f"{server.url}{HEALTH}").headers["content-security-policy"]


@pytest.mark.parametrize("prefix", ["", "cover-"])
@pytest.mark.parametrize("theme", ["asayake", "sumiiro", "hidamari", "kompeito"])
def test_fonts_are_served_from_the_image(server: Server, theme: str, prefix: str) -> None:
    """書体をイメージから配る。外部のサーバーには取りに行かせない（ADR-0020）。"""
    css = httpx.get(f"{server.url}/fonts/{prefix}{theme}.css")
    assert css.status_code == 200
    assert "http" not in css.text
    name = re.findall(r"url\(([\w-]+\.woff2)\)", css.text)[0]
    font = httpx.get(f"{server.url}/fonts/{name}")
    assert font.content.startswith(b"wOF2")
    for response in (css, font):
        assert response.headers["cache-control"] == "public, max-age=604800"
        assert response.headers["x-content-type-options"] == "nosniff"


def test_large_body_is_rejected(server: Server) -> None:
    """大きすぎる入力を読み切らずに断る（S-17）。"""
    api = server.connect()
    response = api("post", "/session", {"loginName": "x", "password": "x" * 2_000_000})
    assert response.status_code == 400


def test_slow_request_is_closed(server: Server) -> None:
    """ヘッダーを送り終えない接続を、いつまでも残さない（S-17）。"""
    with socket.create_connection(split(server.container.address(3000)), timeout=30) as connection:
        connection.sendall(b"GET / HTTP/1.1\r\nHost: x\r\n")
        started = time.monotonic()
        while connection.recv(4096):
            pass
        assert time.monotonic() - started < 25


def test_logs_have_no_secrets(start_container: Callable[..., Container]) -> None:
    """失敗した入力も含めて、パスワードやログイン名をログに出さない。"""
    container = start_container("-e", "MEDOTEH_TLS=off")
    api = connect(f"http://{container.address(3000)}")
    account = {"loginName": "log-user-name", "password": "log secret password"}
    api("post", "/setup", {**account, "code": read_setup_code(container)})
    api("post", "/session", {**account, "password": "log wrong password"})
    api("post", "/session", {**account, "loginName": ["log-user-name"]})
    logs = docker("logs", container.id)
    assert "log-user-name" not in logs and "secret" not in logs and "wrong password" not in logs


@pytest.mark.parametrize("name", ["MEDOTEH_TLS", "MEDOTEH_TRUST_PROXY", "MEDOTEH_PASSWORD_RESET", "MEDOTEH_HTTPS_PORT"])
def test_invalid_settings_stop_startup(image: str, name: str) -> None:
    """設定の書き間違いを無視して、弱い設定で動き始めない。"""
    with pytest.raises(Exception, match="exit status 1"):
        docker("run", "--rm", "--network", "none", "-e", f"{name}=typo", image)
