"""パスキーを作り、署名する、テスト用の認証器。

ブラウザと端末がすることを、1 つずつ変えられる形で行う。正しい応答だけでなく、壊した応答も作るためにある。
"""

import base64
import hashlib
import json
import struct
from dataclasses import dataclass, field, replace
from secrets import token_bytes
from typing import Any

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec

# 認証器の状態（WebAuthn の flags）。
USER_PRESENT, USER_VERIFIED, HAS_KEY = 0x01, 0x04, 0x40

Json = dict[str, Any]


def encode(data: bytes) -> str:
    """Base64url にする。"""
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def decode(text: str) -> bytes:
    """Base64url を戻す。"""
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def cbor(value: Any) -> bytes:
    """CBOR にする。パスキーで使う、整数、文字列、バイト列、配列、連想配列だけに対応する。"""

    def head(kind: int, number: int) -> bytes:
        if number < 24:
            return bytes([kind << 5 | number])
        size = next(size for size in (1, 2, 4) if number < 256**size)
        return bytes([kind << 5 | {1: 24, 2: 25, 4: 26}[size]]) + number.to_bytes(size)

    match value:
        case int():
            return head(0, value) if value >= 0 else head(1, -1 - value)
        case bytes():
            return head(2, len(value)) + value
        case str():
            return head(3, len(value.encode())) + value.encode()
        case list():
            return head(4, len(value)) + b"".join(map(cbor, value))
        case dict():
            return head(5, len(value)) + b"".join(cbor(key) + cbor(item) for key, item in value.items())
    raise TypeError(value)


@dataclass(frozen=True)
class Passkey:
    """1 つのサイトのためのパスキー。項目を変えると、壊した応答を作れる。"""

    origin: str = "https://medoteh.test"
    domain: str = "medoteh.test"
    id: bytes = field(default_factory=lambda: token_bytes(32))
    key: ec.EllipticCurvePrivateKey = field(default_factory=lambda: ec.generate_private_key(ec.SECP256R1()))
    # 登録したときに受け取る、利用者を表す値。
    handle: str | None = None
    flags: int = USER_PRESENT | USER_VERIFIED

    def change(self, **changes: Any) -> "Passkey":
        """項目を変えたものを返す。鍵は同じままになる。"""
        return replace(self, **changes)

    def _client_data(self, kind: str, challenge: str) -> bytes:
        """ブラウザが書く、何のために、どのサイトで署名したか。"""
        data = {"type": kind, "challenge": challenge, "origin": self.origin, "crossOrigin": False}
        return json.dumps(data).encode()

    def _state(self, flags: int, count: int) -> bytes:
        return hashlib.sha256(self.domain.encode()).digest() + bytes([flags]) + struct.pack(">I", count)

    def _response(self, response: Json) -> Json:
        return {"id": encode(self.id), "rawId": encode(self.id), "type": "public-key", "response": response}

    def register(
        self, options: Json, *, kind: str = "webauthn.create", form: str = "none", statement: Json | None = None
    ) -> Json:
        """登録の応答を作る。

        Args:
            options: サーバーが返した条件。
            kind: 署名の目的。
            form: 端末のメーカーの証明の形式。
            statement: 端末のメーカーの証明。
        """
        point = self.key.public_key().public_numbers()
        public_key = cbor({1: 2, 3: -7, -1: 1, -2: point.x.to_bytes(32), -3: point.y.to_bytes(32)})
        credential = bytes(16) + struct.pack(">H", len(self.id)) + self.id + public_key
        attestation = {
            "fmt": form,
            "attStmt": statement or {},
            "authData": self._state(self.flags | HAS_KEY, 0) + credential,
        }
        response = {
            "clientDataJSON": encode(self._client_data(kind, options["challenge"])),
            "attestationObject": encode(cbor(attestation)),
            "transports": ["internal", "future-transport"],
        }
        return self._response(response)

    def sign(self, options: Json, *, kind: str = "webauthn.get", count: int = 0) -> Json:
        """ログインか本人確認の応答を作る。

        Args:
            options: サーバーが返した条件。
            kind: 署名の目的。
            count: 使うたびに増える数。0 なら、数えない端末とする。
        """
        client_data = self._client_data(kind, options["challenge"])
        state = self._state(self.flags, count)
        signature = self.key.sign(state + hashlib.sha256(client_data).digest(), ec.ECDSA(hashes.SHA256()))
        response = {
            "clientDataJSON": encode(client_data),
            "authenticatorData": encode(state),
            "signature": encode(signature),
        }
        return self._response({**response, **({"userHandle": self.handle} if self.handle else {})})
