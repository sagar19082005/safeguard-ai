"""Generate a locally-trusted Root CA and Server SSL Certificate for LAN & Mobile testing.

Produces:
- certs/ca.crt (Root CA certificate - install/trust on Android/iOS/Windows)
- certs/ca.key (Root CA private key)
- certs/server.crt (Server certificate with SAN for localhost and all detected LAN IPs)
- certs/server.key (Server private key)

Both Vite (port 5173) and Uvicorn (port 8000) or Vite reverse proxy can use these.
"""

from datetime import datetime, timedelta, timezone
import ipaddress
from pathlib import Path
import socket
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID


def get_all_lan_ips() -> list[str]:
    """Retrieve all local IPv4 addresses."""
    ips = set()
    # 1. Routing probe
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.add(s.getsockname()[0])
        s.close()
    except Exception:
        pass

    # 2. Hostname lookup
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None):
            ip = info[4][0]
            if ":" not in ip and not ip.startswith("127."):
                ips.add(ip)
    except Exception:
        pass

    valid = []
    for ip in sorted(ips):
        try:
            addr = ipaddress.ip_address(ip)
            if not addr.is_loopback and not addr.is_link_local:
                valid.append(ip)
        except ValueError:
            pass
    return valid or ["127.0.0.1"]


def generate_ssl_certificates(output_dir: Path | None = None) -> dict[str, str]:
    """Generate CA and server certificate with SANs for all detected LAN IPs and localhost."""
    if output_dir is None:
        output_dir = Path(__file__).resolve().parent.parent.parent / "certs"
    output_dir.mkdir(parents=True, exist_ok=True)

    ca_key_path = output_dir / "ca.key"
    ca_crt_path = output_dir / "ca.crt"
    server_key_path = output_dir / "server.key"
    server_crt_path = output_dir / "server.crt"

    # 1. Generate or load Root CA
    if ca_key_path.exists() and ca_crt_path.exists():
        with open(ca_key_path, "rb") as f:
            ca_key = serialization.load_pem_private_key(f.read(), password=None)
        with open(ca_crt_path, "rb") as f:
            ca_cert = x509.load_pem_x509_certificate(f.read())
    else:
        ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        ca_name = x509.Name([
            x509.NameAttribute(NameOID.COUNTRY_NAME, "US"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "SafeGuard AI Local Authority"),
            x509.NameAttribute(NameOID.COMMON_NAME, "SafeGuard AI Local Root CA"),
        ])
        now = datetime.now(timezone.utc)
        ca_cert = (
            x509.CertificateBuilder()
            .subject_name(ca_name)
            .issuer_name(ca_name)
            .public_key(ca_key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(days=1))
            .not_valid_after(now + timedelta(days=3650))  # 10 years
            .add_extension(
                x509.BasicConstraints(ca=True, path_length=None),
                critical=True,
            )
            .add_extension(
                x509.KeyUsage(
                    digital_signature=True,
                    content_commitment=False,
                    key_encipherment=False,
                    data_encipherment=False,
                    key_agreement=False,
                    key_cert_sign=True,
                    crl_sign=True,
                    encipher_only=False,
                    decipher_only=False,
                ),
                critical=True,
            )
            .sign(ca_key, hashes.SHA256())
        )

        with open(ca_key_path, "wb") as f:
            f.write(ca_key.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.TraditionalOpenSSL,
                encryption_algorithm=serialization.NoEncryption(),
            ))
        with open(ca_crt_path, "wb") as f:
            f.write(ca_cert.public_bytes(serialization.Encoding.PEM))

    # 2. Server Certificate
    server_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    server_name = x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, "US"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "SafeGuard AI Development"),
        x509.NameAttribute(NameOID.COMMON_NAME, "SafeGuard AI Local Server"),
    ])

    lan_ips = get_all_lan_ips()
    alt_names = [
        x509.DNSName("localhost"),
        x509.DNSName("safeguard.local"),
        x509.IPAddress(ipaddress.IPv4Address("127.0.0.1")),
    ]
    for ip in lan_ips:
        try:
            alt_names.append(x509.IPAddress(ipaddress.IPv4Address(ip)))
        except ValueError:
            pass

    now = datetime.now(timezone.utc)
    server_cert = (
        x509.CertificateBuilder()
        .subject_name(server_name)
        .issuer_name(ca_cert.subject)
        .public_key(server_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=825))  # max modern TLS validity
        .add_extension(
            x509.BasicConstraints(ca=False, path_length=None),
            critical=True,
        )
        .add_extension(
            x509.SubjectAlternativeName(alt_names),
            critical=False,
        )
        .add_extension(
            x509.ExtendedKeyUsage([
                ExtendedKeyUsageOID.SERVER_AUTH,
                ExtendedKeyUsageOID.CLIENT_AUTH,
            ]),
            critical=False,
        )
        .sign(ca_key, hashes.SHA256())
    )

    with open(server_key_path, "wb") as f:
        f.write(server_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.TraditionalOpenSSL,
            encryption_algorithm=serialization.NoEncryption(),
        ))
    with open(server_crt_path, "wb") as f:
        f.write(server_cert.public_bytes(serialization.Encoding.PEM))

    return {
        "ca_crt": str(ca_crt_path),
        "ca_key": str(ca_key_path),
        "server_crt": str(server_crt_path),
        "server_key": str(server_key_path),
        "ips": lan_ips,
    }


if __name__ == "__main__":
    res = generate_ssl_certificates()
    print("SSL Certificates successfully generated:")
    print(f"  Root CA: {res['ca_crt']}")
    print(f"  Server Cert: {res['server_crt']}")
    print(f"  Server Key:  {res['server_key']}")
    print(f"  Subject Alternative Names: localhost, 127.0.0.1, {', '.join(res['ips'])}")
