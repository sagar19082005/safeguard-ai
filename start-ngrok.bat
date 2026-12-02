@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ========================================================
echo   SafeGuard AI - ngrok HTTPS Mobile Tunnel Launcher
echo ========================================================
echo.

where ngrok >nul 2>&1
if errorlevel 1 (
  echo [ERROR] ngrok was not found on your system PATH.
  echo Download it from: https://ngrok.com/download
  pause
  exit /b 1
)

echo [INFO] Inspecting ngrok authtoken...
if not "%NGROK_AUTHTOKEN%"=="" (
  echo [INFO] Applying NGROK_AUTHTOKEN from environment...
  ngrok config add-authtoken "%NGROK_AUTHTOKEN%"
) else if exist backend\.env (
  for /f "usebackq tokens=1,* delims==" %%a in ("backend\.env") do (
    if /I "%%a"=="NGROK_AUTHTOKEN" set "NGROK_AUTHTOKEN=%%b"
  )
  if defined NGROK_AUTHTOKEN (
    echo [INFO] Applying NGROK_AUTHTOKEN from backend\.env...
    ngrok config add-authtoken "!NGROK_AUTHTOKEN!"
  ) else (
    echo [WARN] No NGROK_AUTHTOKEN found in backend\.env. Tunnel will start without authtoken.
  )
) else (
  echo [WARN] No NGROK_AUTHTOKEN set. Tunnel will start without authtoken.
)

echo [INFO] Starting ngrok tunnel to Vite Web Console (port 5173)...
echo.
echo ========================================================
echo   SafeGuard AI ngrok Tunnel Active
echo   Once connected, open http://localhost:5173/cameras
echo   The QR code and pairing link will automatically
echo   use your public HTTPS ngrok URL!
echo ========================================================
echo.

ngrok http 5173
