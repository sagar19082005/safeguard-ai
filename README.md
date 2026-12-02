# SafeGuard AI

**Camera-Based PPE & Workplace Safety Monitoring Platform**

SafeGuard AI is an automated visual monitoring and safety compliance platform for construction sites, manufacturing plants, and industrial warehouses. It detects missing Personal Protective Equipment (helmets, safety vests, gloves, boots, goggles, harnesses, and masks) using video streams, correlates violations with workers and locations, triggers alerts for safety officers, and generates auditable safety metrics.

This is **Phase 1: Production-Ready Foundation**, featuring complete multi-tenant authentication, organization onboarding, a 16-table relational safety schema, an interactive real-time dashboard, and cloud deployment configuration for Render and Docker.

---

## Architecture Overview

```
[Camera Sources] ──> [Stream Ingestion] ──> [YOLO Person + PPE] ──> [Multi-Object Tracker]
                                                                            │
[Dashboard / Web UI] <── [WebSocket / REST] <── [PostgreSQL] <── [Rule Engine & Violations]
```

### Module Separation & Clean Code Standards
- **Backend**: Built with **FastAPI**, **SQLAlchemy 2.0 (ORM)**, **Pydantic v2 Settings**, **PyJWT**, and **bcrypt**. It supports SQLite for rapid local development and PostgreSQL with connection pooling for production.
- **Frontend**: Single Page Application built with **React 18**, **Vite**, **Tailwind CSS**, **Recharts**, and **Lucide Icons**. Styled with responsive light and dark themes.
- **Deployment**: Native configuration for **Render** (via `render.yaml` Blueprint or manual setup), Docker Compose, and local one-click scripts (`start.bat` / `start.sh`).

---

## Directory Structure

```
aisafeguard/
├── .gitignore                     # Git ignore rules for Python, Node, and environments
├── docker-compose.yml             # Local multi-container stack (Postgres + API + Web)
├── render.yaml                    # Infrastructure-as-code Blueprint for Render
├── start.bat                      # 1-Click launcher for Windows
├── start.sh                       # 1-Click launcher for Linux / macOS
├── README.md                      # Complete project documentation
│
├── backend/                       # Python / FastAPI Backend
│   ├── .env.example               # Backend environment variables template
│   ├── Dockerfile                 # Production container build for API
│   ├── requirements.txt           # Explicit Python dependencies with pinned versions
│   └── app/
│       ├── __init__.py
│       ├── config.py              # Robust Pydantic settings with Render URL fixers
│       ├── db.py                  # Database engine, session maker, and dependencies
│       ├── main.py                # App factory, CORS, SPA static serving, lifespan
│       ├── models.py              # 16 database tables with timestamps, FKs & indexes
│       ├── security.py            # Password hashing, JWT token creation, RBAC checks
│       ├── routers/
│       │   ├── __init__.py
│       │   ├── auth.py            # Organization setup, login, current user (/me)
│       │   └── dashboard.py       # Aggregated safety stats & violation charts
│       ├── schemas/
│       │   ├── __init__.py
│       │   └── auth.py            # Pydantic request & response schemas
│       └── services/
│           └── __init__.py
│
└── frontend/                      # React / Vite Frontend
    ├── .env.example               # Frontend environment variables template
    ├── Dockerfile                 # Multi-stage production container build (Nginx)
    ├── nginx.conf                 # Nginx SPA router & API reverse proxy configuration
    ├── index.html                 # HTML shell with viewport and theme meta
    ├── package.json               # Frontend dependencies and npm scripts
    ├── postcss.config.js          # PostCSS configuration for Tailwind
    ├── tailwind.config.js         # Tailwind theme with CSS variable tokens
    ├── vite.config.js             # Vite bundler configuration with dev proxy
    ├── public/
    │   └── shield.svg             # Application logo
    └── src/
        ├── App.jsx                # Router configuration with protected routes
        ├── index.css              # Global styles, Tailwind directives, dark mode tokens
        ├── main.jsx               # Application entry point with theme persistence
        ├── api.js                 # Backwards-compatible API re-export
        ├── auth.jsx               # Backwards-compatible Auth context re-export
        ├── nav.js                 # Backwards-compatible Navigation config re-export
        ├── components/
        │   └── Layout.jsx         # Responsive sidebar layout, top bar, theme switcher
        ├── hooks/
        │   └── useAuth.jsx        # Auth context, session management & token persistence
        ├── lib/
        │   ├── api.js             # Standardized fetch client with JWT injection
        │   └── nav.js             # Navigation structure & roadmap for later phases
        └── pages/
            ├── Dashboard.jsx      # Live compliance metrics, 7-day trend, PPE breakdown
            ├── Login.jsx          # Dual-mode screen: First-run setup & User sign-in
            └── Planned.jsx        # Future phase placeholder view with roadmap info
```

---

## LiveKit multi-mobile cameras (WebRTC)

SafeGuard can stream many phones from **different networks/locations** through [LiveKit Cloud](https://livekit.io). Tokens are minted only by FastAPI; `LIVEKIT_API_SECRET` never appears in frontend JavaScript.

**Room architecture:** one LiveKit room per organization (`sg-org-{organization_id}`). Each phone publishes as identity `cam-{camera_id}` with its own camera name/location in metadata. The dashboard joins once as `viewer-{user_id}` and subscribes to every camera independently.

**AI pipeline:** LiveKit carries the live video for the dashboard. The phone also posts JPEG samples to the existing `/api/streams/mobile-frame/...` path so the RF-DETR PPE detector (`note_frame` → violations/alerts) stays unchanged. Image upload, video upload, alerts, and dashboard APIs are untouched. If LiveKit is offline, the previous MJPEG/JPEG path still works.

### Environment

Add your own LiveKit project credentials to the local `backend/.env` file:

```env
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your_livekit_api_key
LIVEKIT_API_SECRET=your_livekit_api_secret
```

Never put real credentials in source files or documentation. Configure production
credentials as Render environment variables. If credentials previously embedded in
this project's local files were used or shared publicly, rotate them with their providers.

### Connect multiple phones

1. Start the stack with `start.bat` / `start.sh` (do not put the API secret in the browser).
2. Open **Camera Fleet → Connect Mobile Camera**, set a unique name and location, generate the QR.
3. Open the pairing URL on each phone over **HTTPS** (trusted mkcert, ngrok, or deployed site), allow camera, tap **Start Live Video Stream**.
4. Open **Live Monitoring** — each LiveKit publisher appears as its own tile with name/location; PPE overlays still come from real model inference.

---

## Quick Start (Local Development)

### AI PPE detection

Image and video analysis use the Apache-2.0 [RF-DETR PPE model and helmet classifier](https://huggingface.co/infra-intelligence/ppe-rfdetr-small), pinned to model revision `9e01a6f2b8d434df6ca9c664711eb0d07e18c076`. The detector identifies people, heads, and safety vests; a separate trained head classifier determines helmet worn/not worn. ONNX Runtime runs both models on CPU. The model files (about 210 MB total) download to the Hugging Face cache when the first analysis runs, so that first request needs internet access; later requests reuse the cache. To preload or relocate the cache, use `AISAFEGUARD_MODEL_CACHE`. For offline use, download both ONNX files from the pinned model revision and set `AISAFEGUARD_PPE_DETECTOR_ONNX` and `AISAFEGUARD_PPE_HELMET_ONNX` to their paths.

The image API accepts JPEG, PNG, WEBP, BMP, GIF, and TIFF image content (up to 15 MB), independent of the uploaded filename extension. Every accepted upload is decoded and passed to a fresh inference; model sessions are loaded once and reused, but detection reports are not cached. The API returns people/helmet-status counts, per-person `on`, `off`, or `unknown` status, confidence values, and bounding boxes. Helmet status uses an uncertainty band: classifier probabilities from 0.4 through 0.6 are reported as `unknown`. Helmet boxes represent the detected head region used by the helmet classifier, not an exact helmet contour—the model does not directly localize helmet edges. No head detected means `unknown`, not assumed compliant or noncompliant. Video overlays show detections for the sampled frame nearest the playhead (one sample per second by default). Detection confidence is not a safety certification: the model card reports 85.7% recall for missing helmets on its first-use evaluation set, and small, distant, occluded, or unusual views can be missed. Human review remains necessary.

This detector's model card and weights specify Apache-2.0; see the linked model card for its attribution and evaluation details. It is not the previous Ultralytics YOLOv8 model. The detector no longer falls back to OpenCV HOG, Haar cascades, or color thresholds if model loading or inference fails; analysis reports a clear error instead.

### Option 1: Automatic 1-Click Launch (Recommended)

- **Windows**: Double-click `start.bat` or run in terminal:
  ```cmd
  start.bat
  ```
- **Linux / macOS**: Run in terminal:
  ```bash
  chmod +x start.sh
  ./start.sh
  ```

This automatically:
1. Validates that Python 3.10+ and Node.js 18+ are installed.
2. Generates a secure random `SECRET_KEY` in `backend/.env`.
3. Creates a Python virtual environment (`backend/.venv`) and installs all dependencies.
4. Starts the FastAPI backend with hot reloading, listening on all interfaces at port `8000`.
5. Installs npm packages and launches Vite on all interfaces at port `5173`.
6. Opens the application in your browser.

---

### Option 2: Manual Setup

#### 1. Backend Setup
```bash
cd backend
python -m venv .venv

# Activate virtual environment
# Windows:
.venv\Scripts\activate
# Linux/macOS:
source .venv/bin/activate

pip install -r requirements.txt

# Create .env file
cp .env.example .env
# Set a secure SECRET_KEY in backend/.env:
python -c "import secrets; print('SECRET_KEY=' + secrets.token_hex(32))"

# Start backend server
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

#### 2. Frontend Setup (New Terminal)
```bash
cd frontend
npm install
npm run dev
```
Open **`http://localhost:5173`** in your browser.

### Connect a phone camera over local Wi-Fi

The local Vite server listens on `0.0.0.0:5173`; FastAPI listens on `0.0.0.0:8000`. Pairing uses the frontend's current origin and, in development, the detected laptop IPv4 address. If detection selects the wrong adapter or VPN, enter the laptop's Wi-Fi IPv4 shown by `ipconfig` in the camera setup. You may set `LAN_IP=<your-wifi-ipv4>` in `backend/.env` to override automatic detection. The mobile browser sends API calls and video frames back through port `5173`; port `8000` is only required for direct API access.

**Live camera video needs a trusted HTTPS origin.** HTTP pairing pages can open on a phone, but mobile browsers block `getUserMedia` on an HTTP LAN address. A self-signed certificate from Vite's `dev:https` command is not trusted by the phone. For a trusted local certificate:

1. Install [mkcert](https://github.com/FiloSottile/mkcert) on the development laptop and run `mkcert -install`.
2. Find the laptop's Wi-Fi IPv4 address (`ipconfig` on Windows), then create a certificate containing that address and localhost:
   ```powershell
   mkcert -cert-file dev-cert.pem -key-file dev-key.pem <laptop-wifi-ipv4> localhost 127.0.0.1
   ```
   Keep the private key out of source control. If the laptop's IP changes, regenerate the certificate or reserve that address in the router.
3. Configure and run Vite from `frontend` (use the actual absolute certificate paths):
   ```powershell
   $env:VITE_HTTPS = "true"
   $env:VITE_HTTPS_CERT = "C:\path\to\dev-cert.pem"
   $env:VITE_HTTPS_KEY = "C:\path\to\dev-key.pem"
   npm run dev
   ```
4. Install/trust mkcert's `rootCA.pem` on the phone (`mkcert -CAROOT` shows its location). Android and iOS require explicitly trusting a user-installed CA; do not copy or install `rootCA-key.pem`. Then reopen the dashboard at `https://<laptop-wifi-ipv4>:5173`, generate a fresh pairing QR, and allow camera access in the mobile browser.

If the phone cannot load the URL, first open `http://<laptop-wifi-ipv4>:5173` from the phone to check LAN reachability. If Windows Firewall blocks it, add a narrowly scoped inbound rule for local-subnet devices (elevated PowerShell):

```powershell
New-NetFirewallRule -DisplayName "AISafeguard Vite (LAN)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 5173 -RemoteAddress LocalSubnet -Profile Any
```

Port `8000` only needs an inbound rule if accessing FastAPI directly. If both devices are on the same Wi-Fi but the page still cannot load, check router guest-network settings and disable AP/client isolation; some corporate or public Wi-Fi networks prohibit device-to-device traffic.

Production pairing is kept separate: deployed builds use the deployed frontend's current origin, while only Vite development builds use a laptop LAN address.

---

### Option 3: Docker Compose (PostgreSQL Stack)

Set `SECRET_KEY` and `POSTGRES_PASSWORD` in the shell before starting Compose. Generate
them independently; use an alphanumeric database password because it is included in the
PostgreSQL connection URL. The secret key must be at least 32 characters.

PowerShell:
```powershell
$env:SECRET_KEY = (python -c "import secrets; print(secrets.token_hex(32))")
$env:POSTGRES_PASSWORD = (python -c "import secrets; print(secrets.token_hex(24))")
```

Linux/macOS:
```bash
export SECRET_KEY="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
export POSTGRES_PASSWORD="$(python3 -c 'import secrets; print(secrets.token_hex(24))')"
```

```bash
docker compose up --build
```
- Web Application: `http://localhost:3000`
- API & Docs: `http://localhost:8000/docs`
- PostgreSQL: `localhost:5432`
- PostgreSQL data and uploaded media persist in named Docker volumes.

---

## Render Deployment Guide

AISafeguard is built specifically to deploy seamlessly on **Render** without path errors, missing dependencies, or database protocol mismatches.

### Method A: Deploy via Render Blueprint (Easiest)

1. Push your repository to **GitHub** or **GitLab**.
2. Log in to your [Render Dashboard](https://dashboard.render.com/).
3. Click **New +** -> **Blueprint**.
4. Connect your repository. Render will automatically detect `render.yaml`.
5. Render will provision:
   - **`aisafeguard-db`**: A managed PostgreSQL database.
   - **`aisafeguard-api`**: A Python web service.
   - **`aisafeguard-web`**: A static site frontend.
6. Click **Apply**. Once built, your site will be live.

---

### Method B: Manual Service Creation on Render

If you prefer to configure services manually on Render:

#### 1. Create the PostgreSQL Database
- Click **New +** -> **PostgreSQL**.
- Name: `aisafeguard-db`
- Database: `safeguard`
- User: `safeguard`
- Plan: **Free**
- Click **Create Database**. Copy the **Internal Database URL**.

#### 2. Create the Backend Web Service
- Click **New +** -> **Web Service**.
- Connect your repository.
- Configure:
  | Setting | Value |
  |---|---|
  | **Name** | `aisafeguard-api` |
  | **Region** | Oregon (or closest to you) |
  | **Root Directory** | `backend` |
  | **Runtime** | `Python 3` |
  | **Build Command** | `pip install -r requirements.txt` |
  | **Start Command** | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
  | **Health Check Path** | `/api/health` |
- Add Environment Variables:
  | Key | Value / Instructions |
  |---|---|
  | `SECRET_KEY` | Generate a 64-character hex string (e.g. `python -c "import secrets; print(secrets.token_hex(32))"`) |
  | `DATABASE_URL` | Paste your Render PostgreSQL **Internal Database URL** *(Note: SafeGuard automatically handles `postgres://` -> `postgresql+psycopg://` conversion)* |
  | `CORS_ORIGINS` | `https://<your-frontend-subdomain>.onrender.com,http://localhost:5173` |
  | `PYTHON_VERSION` | `3.12.0` |
  | `APP_ENV` | `production` |
  | `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL` | Configure for production password recovery; keep credentials in Render environment settings |
  | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Optional; configure in Render for LiveKit multi-camera streaming |
- Click **Create Web Service**.

#### 3. Create the Frontend Static Site
- Click **New +** -> **Static Site**.
- Connect your repository.
- Configure:
  | Setting | Value |
  |---|---|
  | **Name** | `aisafeguard-web` |
  | **Root Directory** | `frontend` |
  | **Build Command** | `npm install && npm run build` |
  | **Publish Directory** | `dist` |
- Add Environment Variable:
  | Key | Value |
  |---|---|
  | `VITE_API_URL` | `https://aisafeguard-api.onrender.com` (use your actual backend service URL) |
- Add Rewrite Rule (Under "Redirects / Rewrites"):
  | Type | Source | Destination |
  |---|---|---|
  | **Rewrite** | `/*` | `/index.html` |
- Click **Create Static Site**.

---

## Key Deployment Fixes Applied in This Rebuild

1. **Render PostgreSQL Protocol Fix**:
   Render provides connection strings starting with `postgres://`, which SQLAlchemy 2.0 rejects with `NoSuchModuleError`. In `backend/app/config.py`, an automated validator converts `postgres://` and `postgresql://` into `postgresql+psycopg://`.
2. **CORS Origins Parsing**:
   Environment variables passed to cloud hosts are plain strings. A custom validator parses comma-separated strings (e.g. `https://app.render.com,http://localhost:5173`) into clean list representations for FastAPI's `CORSMiddleware`.
3. **Dynamic Port Binding**:
   Render assigns a dynamic `$PORT` environment variable. The start commands and Dockerfiles bind to `0.0.0.0` and read `$PORT`.
4. **Resilient `.env` File Discovery**:
   Rather than relying on the process's working directory, `config.py` searches relative to its module location, ensuring local `.env` and production environment variables work consistently.
5. **SPA Routing Support**:
   When serving built frontend assets through FastAPI, single-page application routes (e.g. `/live`, `/alerts`, `/login`) are routed back to `index.html` instead of returning 404 errors.
6. **Self-Contained Seed Data**:
   On application startup, database tables are created automatically and the 8 core PPE types (Helmet, Vest, Gloves, Shoes, Goggles, Mask, Ear Protection, Harness) are seeded if not present.

Uploaded images, videos, and evidence are written under `backend/static/uploads` by default.
Render's filesystem is ephemeral, so configure a persistent disk mounted at `/var/data`
and set `UPLOADS_DIR=/var/data/uploads` if these files must survive restarts or deployments.
The Render free web service does not include that persistent storage; a disk-backed service
or external object storage must be provisioned separately. Render PostgreSQL persists database records.

---

## API Endpoints Reference

| Method | Endpoint | Description | Auth Required |
|---|---|---|---|
| `GET` | `/api/health` | System and database connectivity check | No |
| `GET` | `/api/auth/status` | Checks if first-run setup has been completed | No |
| `POST` | `/api/auth/register` | First-run setup: creates organization & admin user | No (First run only) |
| `POST` | `/api/auth/login` | Authenticates with email & password, returns JWT | No |
| `GET` | `/api/auth/me` | Returns current user profile | Yes (Bearer Token) |
| `GET` | `/api/dashboard/summary` | Returns aggregated metrics, trends, and charts | Yes (Bearer Token) |

Interactive Swagger documentation is available at **`/docs`** and ReDoc at **`/redoc`**.

---

## Database Models (16 Tables)

1. **`organizations`**: Multi-tenant organizations and data retention policy.
2. **`users`**: User accounts with role-based access (`admin`, `safety_officer`, `viewer`).
3. **`workers`**: Employee registry linked to employee codes, departments, and designations.
4. **`locations`**: Industrial sites and physical workplace zones.
5. **`cameras`**: Camera streams (mobile, webcam, IP RTSP, or recorded video).
6. **`ppe_types`**: Protective equipment registry (helmet, vest, gloves, etc.).
7. **`safety_rules`**: Location-specific safety mandates and severity levels.
8. **`detection_events`**: Raw AI inference log of compliance checks with bounding boxes.
9. **`violations`**: Confirmed safety infractions with evidence photo paths.
10. **`alerts`**: Real-time notifications requiring acknowledgment and resolution.
11. **`alert_assignments`**: Assigns specific safety officers to pending alerts.
12. **`notifications`**: Dispatch history across in-app, browser, and email channels.
13. **`notification_settings`**: User notification channel preferences and sound toggles.
14. **`reports`**: Generated PDF/CSV safety audit reports.
15. **`restricted_zones`**: Polygon boundary definitions for unauthorized area entry.
16. **`audit_logs`**: Tamper-evident log of administrative actions and sign-ins.

---

## Verification & Testing Checklist

- [x] All 16 database models properly mapped with relationships and cascade constraints.
- [x] Password hashing using `bcrypt` and token generation using `pyjwt`.
- [x] SQLite fallback for local development with zero database setup required.
- [x] PostgreSQL support ready for production deployment on Render.
- [x] Frontend compiles cleanly with zero syntax or import errors.
- [x] Responsive layout with dark mode toggle and mobile slide-out drawer.
- [x] `start.bat` and `start.sh` for seamless multi-platform local execution.
- [x] `render.yaml` Blueprint validated for automatic cloud provisioning.
