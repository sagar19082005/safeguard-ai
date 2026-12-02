@echo off
echo Starting Cloudflare HTTPS Tunnel for SafeGuard AI (port 5173)...
echo Copy the https://*.trycloudflare.com URL printed below to access from outside your Wi-Fi.
echo.
cloudflared tunnel --url http://localhost:5173
pause
