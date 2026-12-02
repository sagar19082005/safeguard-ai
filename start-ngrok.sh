#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "========================================================"
echo "  SafeGuard AI - ngrok HTTPS Mobile Tunnel Launcher"
echo "========================================================"
echo ""

if ! command -v ngrok &>/dev/null; then
  echo "[ERROR] ngrok could not be found. Please install ngrok from https://ngrok.com"
  exit 1
fi

if [ -n "${NGROK_AUTHTOKEN:-}" ]; then
  echo "[INFO] Applying NGROK_AUTHTOKEN from environment..."
  ngrok config add-authtoken "$NGROK_AUTHTOKEN"
elif [ -f backend/.env ]; then
  NGROK_AUTHTOKEN=$(grep '^NGROK_AUTHTOKEN=' backend/.env | cut -d= -f2- || true)
  if [ -n "$NGROK_AUTHTOKEN" ]; then
    export NGROK_AUTHTOKEN
    echo "[INFO] Applying NGROK_AUTHTOKEN from backend/.env..."
    ngrok config add-authtoken "$NGROK_AUTHTOKEN"
  else
    echo "[WARN] No NGROK_AUTHTOKEN found in backend/.env. Tunnel will start without authtoken."
  fi
else
  echo "[WARN] No NGROK_AUTHTOKEN set. Tunnel will start without authtoken."
fi

echo "[INFO] Starting ngrok tunnel to Vite Web Console (port 5173)..."
echo "Open https://localhost:5173/cameras to scan the public HTTPS QR code."
echo ""

ngrok http 5173
