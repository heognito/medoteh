"""受け取ったメールを覚える、偽のメールサーバー。本物のメールは送らない。"""

import base64
import socketserver
import ssl
import threading
import time
from dataclasses import dataclass, field
from email import message_from_bytes
from email.message import EmailMessage
from email.policy import default
from typing import Literal

USER = "sender@mail.test"
PASSWORD = "smtp secret 0123456789"


@dataclass(frozen=True)
class Mail:
    """受け取った 1 通。"""

    sender: str
    recipients: list[str]
    message: EmailMessage
    raw: bytes
    # 暗号化した通信で受け取ったか。
    encrypted: bool
    # 認証に使われたユーザー名。認証しなければ `None`。
    user: str | None

    @property
    def subject(self) -> str:
        """件名。"""
        return str(self.message["subject"])

    @property
    def text(self) -> str:
        """ただの文字の本文。"""
        return self._body("plain")

    @property
    def html(self) -> str:
        """HTML の本文。"""
        return self._body("html")

    def _body(self, kind: Literal["plain", "html"]) -> str:
        """指定した形の本文を読む。"""
        part = self.message.get_body((kind,))
        assert part is not None
        return part.get_content()


@dataclass
class FakeSmtp:
    """決めたとおりに応じる、偽のメールサーバー。"""

    port: int = 0
    # STARTTLS に応じるか。
    offers_tls: bool = True
    # 命令ごとの、断る応答。例: `{"RCPT": "550 no such user"}`
    refusals: dict[str, str] = field(default_factory=dict)
    # 最初の応答までに待つ秒数。
    delay: float = 0
    connections: int = 0
    commands: list[str] = field(default_factory=list)
    mails: list[Mail] = field(default_factory=list)

    def reset(self) -> None:
        """前のテストの状態を消す。"""
        self.offers_tls, self.delay, self.connections = True, 0, 0
        self.refusals.clear()
        self.commands.clear()
        self.mails.clear()


def start_smtp(context: ssl.SSLContext, *, implicit_tls: bool = False) -> FakeSmtp:
    """偽のメールサーバーを起動する。コンテナから届くように、すべてのアドレスで待ち受ける。

    Args:
        context: 使う証明書。
        implicit_tls: つないだ直後から暗号化するか。
    """
    fake = FakeSmtp()

    class Handler(socketserver.BaseRequestHandler):
        def handle(self) -> None:
            fake.connections += 1
            try:
                self.talk()
            except OSError:
                pass  # 時間切れや証明書の失敗では、相手が先に切る。

        def use(self, connection: ssl.SSLSocket | None = None) -> None:
            """読み書きする相手を、暗号化した通信に替える。"""
            self.encrypted = connection is not None
            self.connection = connection or self.request
            self.file = self.connection.makefile("rb")

        def say(self, text: str) -> None:
            self.connection.sendall(f"{text}\r\n".encode())

        def talk(self) -> None:
            self.use(context.wrap_socket(self.request, server_side=True) if implicit_tls else None)
            time.sleep(fake.delay)
            self.say("220 mail.test ESMTP")
            user, sender, recipients = None, "", []
            while line := self.file.readline().decode().strip():
                verb = line.split(" ")[0].upper()
                fake.commands.append(verb)
                if verb in fake.refusals:
                    self.say(fake.refusals[verb])
                elif verb == "EHLO":
                    self.say("250-mail.test")
                    if fake.offers_tls and not self.encrypted:
                        self.say("250-STARTTLS")
                    self.say("250 AUTH PLAIN")
                elif verb == "STARTTLS":
                    self.say("220 ready")
                    self.use(context.wrap_socket(self.request, server_side=True))
                elif verb == "AUTH":
                    _, name, password = base64.b64decode(line.split(" ")[2]).decode().split("\0")
                    user = name
                    self.say("235 ok" if (name, password) == (USER, PASSWORD) else "535 秘密の内部の文")
                elif verb == "MAIL":
                    sender = line[line.index("<") + 1 : line.index(">")]
                    recipients = []
                    self.say("250 ok")
                elif verb == "RCPT":
                    recipients.append(line[line.index("<") + 1 : line.index(">")])
                    self.say("250 ok")
                elif verb == "DATA":
                    self.say("354 go")
                    lines = []
                    while (data := self.file.readline()) != b".\r\n":
                        lines.append(data.removeprefix(b"."))
                    raw = b"".join(lines)
                    message = message_from_bytes(raw, policy=default)
                    fake.mails.append(Mail(sender, recipients, message, raw, self.encrypted, user))
                    self.say("250 queued")
                elif verb == "QUIT":
                    self.say("221 bye")
                    return
                else:
                    self.say("250 ok")

    class Server(socketserver.ThreadingTCPServer):
        daemon_threads = True

    server = Server(("0.0.0.0", 0), Handler)
    fake.port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return fake
