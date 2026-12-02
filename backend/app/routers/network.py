"""Network Diagnostics & Local LAN IP Resolution Router.
Enables automatic discovery of laptop/workstation LAN IP addresses for mobile camera streaming.
"""

import os
from pathlib import Path
import socket
from ipaddress import ip_address

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse

from ..services.ssl_generator import generate_ssl_certificates
from ..models import User
from ..config import settings
from ..security import current_user, require_roles

import httpx

router = APIRouter(prefix="/api/network", tags=["Network"])


def get_ngrok_public_url() -> str | None:
    """Detect active HTTPS tunnel URL (TUNNEL_URL env var or ngrok local API 127.0.0.1:4040)."""
    env_url = (
        os.environ.get("TUNNEL_URL")
        or os.environ.get("CLOUDFLARE_TUNNEL_URL")
        or os.environ.get("NGROK_URL")
        or os.environ.get("PUBLIC_TUNNEL_URL")
    )
    if env_url and env_url.strip():
        return env_url.strip().rstrip("/")
    try:
        r = httpx.get("http://127.0.0.1:4040/api/tunnels", timeout=0.6)
        if r.status_code == 200:
            data = r.json()
            tunnels = data.get("tunnels", [])
            # Prefer https tunnel forwarding to port 5173 or 8000
            for t in tunnels:
                proto = t.get("proto")
                public_url = t.get("public_url", "")
                if proto == "https" and public_url:
                    return public_url
            if tunnels:
                return tunnels[0].get("public_url")
    except Exception:
        pass
    return None


def _is_usable_ipv4(value: str) -> bool:
    try:
        address = ip_address(value)
    except ValueError:
        return False
    return (
        address.version == 4
        and not address.is_loopback
        and not address.is_link_local
        and not address.is_unspecified
        and not address.is_multicast
    )


def get_lan_ips() -> list[str]:
    """Discover all usable local IPv4 addresses on this machine."""
    ips = []

    env_ip = os.environ.get("LAN_IP") or os.environ.get("HOST_IP")
    if env_ip and env_ip.strip():
        configured_ip = env_ip.strip()
        return [configured_ip] if _is_usable_ipv4(configured_ip) else []

    sock = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        primary_ip = sock.getsockname()[0]
        if _is_usable_ipv4(primary_ip):
            ips.append(primary_ip)
    except OSError:
        pass
    finally:
        if sock:
            sock.close()

    try:
        hostname = socket.gethostname()
        for item in socket.getaddrinfo(hostname, None):
            ip = item[4][0]
            if _is_usable_ipv4(ip) and ip not in ips:
                ips.append(ip)
    except OSError:
        pass

    return ips


@router.get("/info")
def get_network_info(request: Request, user: User = Depends(current_user)):
    """Retrieve local network addresses and connection parameters for mobile camera streaming."""
    detected = get_lan_ips()
    host_header = request.headers.get("host", "")
    is_render = settings.app_env.strip().lower() in {"production", "prod"}
    ca_crt_path = Path(__file__).resolve().parent.parent.parent / "certs" / "ca.crt"
    ngrok_url = get_ngrok_public_url()

    return {
        "primary_lan_ip": detected[0] if detected else None,
        "available_ips": detected,
        "frontend_port": 5173,
        "backend_port": 8000,
        "is_local_dev": not is_render,
        "is_render": is_render,
        "request_host": host_header,
        "scheme": request.url.scheme,
        "has_ca_cert": ca_crt_path.exists(),
        "ca_cert_download_url": "/api/network/download-ca-cert" if ca_crt_path.exists() else None,
        "ngrok_url": ngrok_url,
    }


@router.get("/download-ca-cert")
def download_root_ca_certificate():
    """Download the local Root CA certificate (ca.crt) to install/trust on Android or iOS devices."""
    if settings.app_env.strip().lower() in {"production", "prod"}:
        raise HTTPException(status_code=404, detail="Local CA certificates are not used in production.")
    ca_crt_path = Path(__file__).resolve().parent.parent.parent / "certs" / "ca.crt"
    if not ca_crt_path.exists():
        # Automatically generate it if missing
        generate_ssl_certificates()
    if not ca_crt_path.exists():
        raise HTTPException(status_code=404, detail="Root CA certificate not found.")

    return FileResponse(
        path=str(ca_crt_path),
        media_type="application/x-x509-ca-cert",
        filename="safeguard-ca.crt",
        headers={
            "Content-Disposition": 'attachment; filename="safeguard-ca.crt"',
        },
    )


@router.post("/generate-certs")
def regenerate_ssl_certs(user: User = Depends(require_roles("admin"))):
    """Trigger generation/regeneration of local Root CA and server certificates with current LAN IP SANs."""
    if settings.app_env.strip().lower() in {"production", "prod"}:
        raise HTTPException(status_code=404, detail="Local certificates are not used in production.")
    res = generate_ssl_certificates()
    return {"ok": True, "details": res}
