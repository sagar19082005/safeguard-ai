#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "========================================================"
echo "  SafeGuard AI - Development Environment Launcher"
echo "========================================================"
echo ""

# Check Python
if ! command -v python3 &>/dev/null; then
  echo "[ERROR] python3 could not be found. Please install Python 3.10+."
  exit 1
fi

# Check Node
if ! command -v npm &>/dev/null; then
  echo "[ERROR] npm could not be found. Please install Node.js 18+."
  exit 1
fi

# Create backend/.env if missing
if [ ! -f backend/.env ]; then
  echo "[INFO] Creating backend/.env with a secure random SECRET_KEY..."
  cat > backend/.env << EOF
SECRET_KEY=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
APP_ENV=development
DATABASE_URL=sqlite:///./safeguard.db
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
EOF
fi

# Setup backend
cd backend
if [ ! -d .venv ]; then
  echo "[INFO] Creating Python virtual environment..."
  python3 -m venv .venv
fi
source .venv/bin/activate
pip install -q -r requirements.txt

# Start backend
echo "[INFO] Generating Local SSL Certificates with LAN IP SAN for Mobile Camera HTTPS..."
python3 app/services/ssl_generator.py

echo "[INFO] Starting SafeGuard API on http://0.0.0.0:8000 (accessible on local network) ..."
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload &
API_PID=$!

trap "kill $API_PID 2>/dev/null || true" EXIT

# Setup frontend
cd ../frontend
if [ ! -d node_modules ]; then
  echo "[INFO] Installing frontend dependencies..."
  npm install --silent
fi

echo "[INFO] Starting SafeGuard Web Console (HTTPS enabled for mobile camera) on https://0.0.0.0:5173 ..."
npm run dev:https &
WEB_PID=$!

trap "kill $API_PID $WEB_PID 2>/dev/null || true" EXIT

sleep 4
(xdg-open https://localhost:5173 || open https://localhost:5173) 2>/dev/null || true
LAN_IP=$(python3 -c "import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('8.8.8.8', 80)); print(s.getsockname()[0]); s.close()" 2>/dev/null || true)

echo ""
echo "========================================================"
echo "  SafeGuard AI is running with Mobile Camera HTTPS!"
echo "  Frontend : https://localhost:5173"
echo "  API Docs : http://127.0.0.1:8000/docs"
if [ -n "$LAN_IP" ]; then
  echo "  Mobile   : https://$LAN_IP:5173 (open Cameras to generate a QR code)"
else
  echo "  Mobile   : LAN IP not detected; find it with ip addr / ifconfig"
fi
echo "========================================================"
echo "Press Ctrl+C to stop both servers."
wait
