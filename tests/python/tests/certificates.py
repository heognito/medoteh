"""テスト用の証明書を、いろいろな形で作る。"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import NameOID

Key = ec.EllipticCurvePrivateKey | rsa.RSAPrivateKey

PEM = serialization.Encoding.PEM
DER = serialization.Encoding.DER
PKCS8 = serialization.PrivateFormat.PKCS8
TRADITIONAL = serialization.PrivateFormat.TraditionalOpenSSL


@dataclass(frozen=True)
class Issued:
    """証明書と、その秘密鍵。"""

    certificate: x509.Certificate
    key: Key

    @property
    def pem(self) -> bytes:
        """PEM の証明書。"""
        return self.certificate.public_bytes(PEM)

    def key_bytes(self, encoding=PEM, form=PKCS8, password: bytes | None = None) -> bytes:
        """指定した形式の秘密鍵。"""
        encryption = serialization.BestAvailableEncryption(password) if password else serialization.NoEncryption()
        return self.key.private_bytes(encoding, form, encryption)


def issue(
    name: str, issuer: Issued | None = None, *, ca: bool = False, days: int = 60, use_rsa: bool = False
) -> Issued:
    """証明書を発行する。

    Args:
        name: 名前。サーバー証明書ではホスト名になる。
        issuer: 発行者。省略すると、自分で署名する。
        ca: ほかの証明書を発行できるものにするか。
        days: 今から期限までの日数。負なら期限切れになる。
        use_rsa: EC ではなく RSA の鍵を使うか。
    """
    key: Key = rsa.generate_private_key(65537, 2048) if use_rsa else ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    now = datetime.now(UTC)
    builder = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer.certificate.subject if issuer else subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=90))
        .not_valid_after(now + timedelta(days=days))
        .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
        .add_extension(
            x509.AuthorityKeyIdentifier.from_issuer_public_key((issuer.key if issuer else key).public_key()),
            critical=False,
        )
    )
    if ca:
        # 端末によっては、証明書を発行できると明記していない認証局を断る。
        usage = dict.fromkeys(
            [
                "digital_signature", "content_commitment", "key_encipherment", "data_encipherment",
                "key_agreement", "encipher_only", "decipher_only",
            ],
            False,
        )  # fmt: skip
        builder = builder.add_extension(x509.KeyUsage(key_cert_sign=True, crl_sign=True, **usage), critical=True)
    else:
        builder = builder.add_extension(x509.SubjectAlternativeName([x509.DNSName(name)]), critical=False)
    return Issued(builder.sign(issuer.key if issuer else key, hashes.SHA256()), key)
