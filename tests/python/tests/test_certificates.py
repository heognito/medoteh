"""管理者が置いた証明書のテスト（docs/architecture/security-and-sharing.md「正式な証明書」）。"""

import json
import socket
import ssl
import subprocess
import time
from collections.abc import Callable
from pathlib import Path

import httpx
import pytest
from cryptography.hazmat.primitives.serialization import BestAvailableEncryption, NoEncryption, PrivateFormat, pkcs12
from cryptography.hazmat.primitives import hashes

from certificates import DER, TRADITIONAL, Issued, issue
from conftest import Container, docker

# 証明書の期限は、OpenSSL も本物の時刻で確かめる。期限は今からの日数で決めるので、いつ実行しても同じ結果になる。
REAL_CLOCK = True

HOST = "medoteh.test"


@pytest.fixture(scope="module")
def chain() -> tuple[Issued, Issued, Issued]:
    """ルート、中間、サーバーの証明書。"""
    root = issue("Test Root", ca=True)
    middle = issue("Test Middle", root, ca=True)
    return root, middle, issue(HOST, middle)


def write(directory: Path, files: dict[str, bytes]) -> None:
    """コンテナの利用者が読めるファイルを置く。"""
    directory.mkdir(exist_ok=True)
    for name, content in files.items():
        (directory / name).write_bytes(content)


def test_file_patterns(image: str, tmp_path: Path, chain: tuple[Issued, Issued, Issued]) -> None:
    """名前、形式、並びの違いを吸収する。使えないものは、理由を付けて断る。"""
    root, middle, leaf = chain
    rsa = issue(HOST, middle, use_rsa=True)
    password = b"open sesame"
    p12 = [middle.certificate, root.certificate]
    legacy = (
        PrivateFormat.PKCS12.encryption_builder()
        .kdf_rounds(2048)
        .key_cert_algorithm(pkcs12.PBES.PBESv1SHA1And3KeyTripleDESCBC)
        .hmac_hash(hashes.SHA1())
        .build(password)
    )

    # 期待する値は（サーバー証明書のほかに送る枚数、中間証明書が足りないか）。文字列なら、失敗の理由に含まれる語。
    cases: dict[str, tuple[dict[str, bytes], tuple[int, bool] | str]] = {
        "three-files": ({"cert.pem": leaf.pem, "chain.pem": middle.pem, "key.pem": leaf.key_bytes()}, (1, False)),
        "unknown-root": ({"cert.pem": leaf.pem + middle.pem, "key.pem": leaf.key_bytes()}, (1, True)),
        "no-intermediate": ({"cert.pem": leaf.pem, "key.pem": leaf.key_bytes()}, (0, True)),
        "all-in-one-wrong-order": ({"cert.pem": leaf.key_bytes() + root.pem + middle.pem + leaf.pem}, (1, False)),
        "certbot": (
            {
                "cert.pem": leaf.pem,
                "chain.pem": middle.pem,
                "fullchain.pem": leaf.pem + middle.pem,
                "privkey.pem": leaf.key_bytes(),
            },
            (1, False),
        ),
        "kubernetes": ({"tls.crt": leaf.pem + middle.pem, "tls.key": leaf.key_bytes(), "ca.crt": root.pem}, (1, False)),
        "der": (
            {
                "cert.pem": leaf.certificate.public_bytes(DER),
                "key.pem": leaf.key_bytes(DER, TRADITIONAL),
                "chain.pem": middle.pem,
            },
            (1, False),
        ),
        "rsa-pkcs1-der": ({"cert.pem": rsa.pem + middle.pem, "key.pem": rsa.key_bytes(DER, TRADITIONAL)}, (1, False)),
        "windows-newlines": (
            {
                "cert.pem": (leaf.pem + middle.pem).replace(b"\n", b"\r\n"),
                "key.pem": leaf.key_bytes().replace(b"\n", b"\r\n"),
            },
            (1, False),
        ),
        "encrypted-key": (
            {
                "cert.pem": leaf.pem + middle.pem,
                "key.pem": leaf.key_bytes(password=password),
                "password.txt": password + b"\n",
            },
            (1, False),
        ),
        "encrypted-der-key": (
            {
                "cert.pem": leaf.pem + middle.pem,
                "key.pem": leaf.key_bytes(DER, password=password),
                "password.txt": password,
            },
            (1, False),
        ),
        "pkcs12-ec": (
            {
                "cert.p12": pkcs12.serialize_key_and_certificates(
                    b"x", leaf.key, leaf.certificate, p12, BestAvailableEncryption(password)
                ),
                "password.txt": password,
            },
            (1, False),
        ),
        "pkcs12-rsa-legacy": (
            {
                "cert.p12": pkcs12.serialize_key_and_certificates(b"x", rsa.key, rsa.certificate, p12, legacy),
                "password.txt": password,
            },
            (1, False),
        ),
        "pkcs12-without-password": (
            {"cert.p12": pkcs12.serialize_key_and_certificates(b"x", rsa.key, rsa.certificate, p12, NoEncryption())},
            (1, False),
        ),
        "own-self-signed": ({"cert.pem": root.pem, "key.pem": root.key_bytes()}, (0, False)),
        "wrong-key": ({"cert.pem": leaf.pem, "key.pem": rsa.key_bytes()}, "組になる"),
        "no-key": ({"cert.pem": leaf.pem}, "組になる"),
        "two-pairs": (
            {"cert.pem": leaf.pem, "key.pem": leaf.key_bytes(), "tls.crt": rsa.pem, "tls.key": rsa.key_bytes()},
            "2 つ以上",
        ),
        "missing-password": ({"cert.pem": leaf.pem, "key.pem": leaf.key_bytes(password=password)}, "password.txt"),
        "broken": ({"cert.pem": b"broken", "key.pem": leaf.key_bytes()}, "cert.pem"),
    }
    for name, (files, expected) in cases.items():
        # 鎖がそろっていると判断できるのは、独自の認証局のルート証明書も置いたときだけである。
        needs_root = expected == (1, False) and "cert.p12" not in files
        write(tmp_path / name, {**files, "ca.crt": root.pem} if needs_root else files)
    script = """
      const { loadProvided } = await import("/app/src/server/provided-certificate.ts");
      const { createSecureContext } = await import("node:tls");
      const result = {};
      for (const name of process.argv.slice(1)) {
        try {
          const { cert, key, incompleteChain } = loadProvided(`/cases/${name}`);
          createSecureContext({ cert, key });
          result[name] = [cert.split("BEGIN CERTIFICATE").length - 2, incompleteChain];
        } catch (error) { result[name] = error.message; }
      }
      console.log(JSON.stringify(result));
    """
    tmp_path.chmod(0o755)
    output = docker(
        "run", "--rm", "--network", "none", "-v", f"{tmp_path}:/cases:ro", image,
        "node", "--input-type=module", "-e", script, *cases,
    )  # fmt: skip
    results = json.loads(output)
    for name, (_, expected) in cases.items():
        if isinstance(expected, str):
            assert expected in results[name], name
        else:
            assert results[name] == list(expected), name


def served_certificate(container: Container) -> str:
    """サーバーが今送っている証明書を返す。"""
    host, port = container.address(3443).split(":")
    return ssl.get_server_certificate((host, int(port)))


def test_provided_certificate_is_served_and_reloaded(
    start_container: Callable[..., Container], tmp_path: Path, chain: tuple[Issued, Issued, Issued]
) -> None:
    """置かれた証明書を使い、変わったら再起動せずに読み直す。壊れたものに変わっても、前のものを使い続ける。"""
    root, middle, leaf = chain
    folder = tmp_path / "certs"
    write(folder, {"cert.pem": leaf.pem + middle.pem, "key.pem": leaf.key_bytes()})
    container = start_container("-v", f"{folder}:/certs:ro")

    # ルートだけを信頼する端末から、名前の検証も含めてつながる。
    context = ssl.create_default_context(cadata=root.pem.decode())
    host, port = container.address(3443).split(":")
    with context.wrap_socket(socket.create_connection((host, int(port))), server_hostname=HOST) as connection:
        connection.sendall(f"GET /api/v1/health HTTP/1.1\r\nHost: {HOST}\r\nConnection: close\r\n\r\n".encode())
        response = b"".join(iter(lambda: connection.recv(4096), b"")).decode()
    assert "200 OK" in response and "strict-transport-security: max-age=" in response.lower()

    renewed = issue(HOST, middle)
    write(folder, {"cert.pem": renewed.pem + middle.pem, "key.pem": renewed.key_bytes()})
    deadline = time.monotonic() + 25
    while served_certificate(container) != renewed.pem.decode():
        assert time.monotonic() < deadline, "読み直されない"
        time.sleep(0.5)

    write(folder, {"cert.pem": b"broken"})
    while (
        "前のものを使い続ける"
        not in subprocess.run(["docker", "logs", container.id], capture_output=True, text=True).stderr
    ):
        assert time.monotonic() < deadline + 15, "失敗が知らされない"
        time.sleep(0.5)
    assert served_certificate(container) == renewed.pem.decode()


def test_unusable_certificate_stops_startup(
    start_container: Callable[..., Container], tmp_path: Path, chain: tuple[Issued, Issued, Issued]
) -> None:
    """使えない証明書が置かれていたら、黙って自己署名に切り替えずに止まる。"""
    folder = tmp_path / "certs"
    write(folder, {"cert.pem": chain[2].pem, "key.pem": chain[0].key_bytes()})
    with pytest.raises(AssertionError, match="組になる"):
        start_container("-v", f"{folder}:/certs:ro")


def test_expired_certificate_is_used_with_warning(
    start_container: Callable[..., Container], tmp_path: Path, chain: tuple[Issued, Issued, Issued]
) -> None:
    """期限切れでも止まらず、ログで知らせる。"""
    folder = tmp_path / "certs"
    expired = issue(HOST, chain[1], days=-1)
    write(folder, {"cert.pem": expired.pem + chain[1].pem, "key.pem": expired.key_bytes()})
    container = start_container("-v", f"{folder}:/certs:ro")
    assert served_certificate(container) == expired.pem.decode()
    logs = subprocess.run(["docker", "logs", container.id], capture_output=True, text=True).stderr
    assert "expired" in logs


def test_self_signed_does_not_send_hsts(start_container: Callable[..., Container]) -> None:
    """自己署名で HSTS を送ると、警告を承認して開けなくなるので送らない。"""
    container = start_container()
    response = httpx.get(f"https://{container.address(3443)}/api/v1/health", verify=False)
    assert "strict-transport-security" not in response.headers
