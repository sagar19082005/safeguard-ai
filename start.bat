@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ========================================================
echo   SafeGuard AI - Full Stack Launcher (with ngrok HTTPS)
echo ========================================================
echo.

REM ── 1. Check Python ──────────────────────────────────────
where python >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python not found. Install Python 3.10+ and add to PATH.
  pause & exit /b 1
)

REM ── 2. Check Node.js ─────────────────────────────────────
where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm not found. Install Node.js 18+ and add to PATH.
  pause & exit /b 1
)

REM ── 3. Backend .env ──────────────────────────────────────
if not exist backend\.env (
  echo [INFO] Generating backend\.env configuration...
  python -c "import secrets; print('SECRET_KEY=' + secrets.token_hex(32))" > backend\.env
  echo APP_ENV=development>> backend\.env
  echo DATABASE_URL=sqlite:///./safeguard.db>> backend\.env
  echo CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173>> backend\.env
)

REM ── 4. Backend venv + install ────────────────────────────
cd backend
if not exist .venv (
  echo [INFO] Creating Python virtual environment...
  python -m venv .venv
)
echo [INFO] Installing backend dependencies...
call .venv\Scripts\activate
python -m pip install --upgrade pip -q
pip install -r requirements.txt -q
if errorlevel 1 (
  echo [ERROR] Backend dependencies failed.
  pause & exit /b 1
)

REM ── 5. Start Backend ─────────────────────────────────────
echo [INFO] Starting SafeGuard AI Backend on 0.0.0.0:8000...
start "SafeGuard Backend" cmd /k "cd /d %~dp0backend && call .venv\Scripts\activate && uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload"

REM ── 6. Frontend install ──────────────────────────────────
cd ..\frontend
if not exist node_modules (
  echo [INFO] Installing frontend dependencies...
  call npm install
)

REM ── 7. Start Frontend ────────────────────────────────────
echo [INFO] Starting SafeGuard AI Frontend on 0.0.0.0:5173...
start "SafeGuard Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"

REM ── 8. Wait for servers to come up ───────────────────────
echo [INFO] Waiting 6s for servers to initialize...
timeout /t 6 >nul

REM ── 9. Start ngrok HTTPS tunnel ──────────────────────────
echo [INFO] Starting ngrok HTTPS tunnel for mobile camera access...
echo.
echo  *** IMPORTANT: Look for the ngrok HTTPS URL below.      ***
echo  *** Copy https://xxxx.ngrok-free.app to your phone.     ***
echo  *** Paste it in Cameras -> Connect Mobile -> Browser QR ***
echo.
start "ngrok HTTPS Tunnel" cmd /k call "%~dp0start-ngrok.bat"

REM ── 10. Open browser ─────────────────────────────────────
timeout /t 3 >nul
start http://localhost:5173

echo.
echo ========================================================
echo   SafeGuard AI is RUNNING!
echo.
echo   Dashboard  : http://localhost:5173
echo   API Docs   : http://localhost:8000/docs
echo   Mobile URL : Use the ngrok HTTPS URL from the ngrok window
echo.
echo   For mobile camera: Cameras -> Connect Mobile -> Browser QR
echo   Open the ngrok HTTPS URL on your phone, tap Start Live Stream
echo ========================================================
echo.
cd ..
