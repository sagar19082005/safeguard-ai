# SafeGuard AI

**Camera-Based PPE & Workplace Safety Monitoring Platform**

SafeGuard AI is a visual workplace-safety monitoring application. Its current ONNX pipeline detects people, safety vests, and helmet status (classified from detected head regions). It supports uploaded image/video analysis and camera streams, zone-specific PPE requirements, database-backed violations and alerts from live detections, and organization-scoped dashboards. Image/video analysis returns reports; it does not itself persist violations or create alerts. The model does not currently detect gloves, boots, goggles, masks, or harnesses, and the application does not identify or track named workers.

The project uses FastAPI, SQLAlchemy, PostgreSQL (SQLite for local development), React, and Vite. Render and Docker configuration are included. The checked-in Render Blueprint uses free-tier resources for a short-lived demo; its filesystem is ephemeral and its free PostgreSQL database expires, so it is not a durable production deployment.

---

## Architecture Overview

```
[Camera / Upload] ──> [Stream Ingestion] ──> [RF-DETR ONNX + Helmet Classifier]
                                                   │
[React Dashboard] <── [REST / SSE] <── [PostgreSQL] <── [Zone Rules, Violations & Alerts]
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
├── backend/                       # Python / FastAPI backend
│   ├── .env.example               # Backend environment variables template
│   ├── Dockerfile                 # Production container build for API
│   ├── requirements.txt           # Python runtime dependencies
│   └── app/
│       ├── __init__.py
│       ├── config.py              # Robust Pydantic settings with Render URL fixers
│       ├── db.py                  # Database engine, session maker, and dependencies
│       ├── main.py                # App factory, CORS, SPA static serving, lifespan
│       ├── models.py              # 16 database tables with timestamps, FKs & indexes
│       ├── security.py            # Password hashing, JWT token creation, RBAC checks
│       ├── routers/               # Auth, cameras, streams, zones, alerts, analysis, reports
│       ├── schemas/               # Pydantic request and response schemas
│       └── services/              # Inference, stream management, and maintenance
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
            └── ...                # Dashboard, monitoring, camera, zone, alert, and report screens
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

The image API accepts JPEG, PNG, WEBP, BMP, GIF, and TIFF image content up to 15 MB and 25 megapixels, independent of the uploaded filename extension. Every accepted upload is decoded and passed to fresh inference; model sessions are loaded once and reused. The API returns helmet/vest status, confidence values, and bounding boxes. Helmet status uses an uncertainty band: classifier probabilities from 0.4 through 0.6 are reported as `unknown`. Helmet boxes represent the detected head region, not an exact helmet contour. No head detection means `unknown`, not assumed compliant or noncompliant. Video analysis samples frames (one per second by default, capped at about 180 frames). Detection confidence is not a safety certification; small, distant, occluded, or unusual views can be missed. Human review remains necessary.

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

The checked-in Blueprint provisions only Render free-tier resources. It is suitable for evaluation, not dependable or durable production use. Render documents important free-tier restrictions, including ephemeral web-service filesystems, service spin-down, and expiring free PostgreSQL databases.

### Method A: Deploy via Render Blueprint (Easiest)

1. Push your repository to **GitHub** or **GitLab**.
2. Log in to your [Render Dashboard](https://dashboard.render.com/).
3. Click **New +** -> **Blueprint**.
4. Connect your repository. Render will automatically detect `render.yaml`.
5. Render will provision:
   - **`aisafeguard-db`**: A free 1 GB PostgreSQL database that expires 30 days after creation.
   - **`aisafeguard-api`**: A free Python web service with 512 MB RAM, no persistent disk, and an ephemeral filesystem.
   - **`aisafeguard-web`**: A static site frontend.
6. Click **Apply**. After the build completes, the site can be evaluated subject to the limitations below.

The Blueprint generates `SECRET_KEY` and wires `DATABASE_URL`, CORS, and the frontend API URL. Uploads and model cache use `/tmp/aisafeguard/`; this is deliberately temporary on the free service. SMTP and LiveKit are not configured because neither is required for basic application startup. Password-recovery email and LiveKit WebRTC publishing therefore remain unavailable unless separately configured.

### Free-tier behavior and data loss

- Render free web services have 0.1 CPU and 512 MB RAM, and spin down after 15 minutes without inbound traffic. Requests while spun down can incur a cold-start delay.
- The backend filesystem is ephemeral. Uploaded videos, generated violation-evidence snapshots, and cached model files under `/tmp/aisafeguard/` are lost after a restart, redeploy, or spin-down. Database rows can remain while the database exists, but evidence links to deleted files will no longer work.
- The ONNX model files total about 210 MB and must be downloaded again after the cache is lost. Model loading/inference may be slow or exceed the free service's memory; it has not been verified on Render's free instance.
- Camera buffers, mobile pairing tokens, and in-progress video-analysis task state are process-local and are lost when the service stops. Camera monitoring cannot be promised as continuous or reliable on a service that spins down; physical cameras, remote networks, and actual inference also require deployment testing.
- Free PostgreSQL has a 1 GB storage limit and expires 30 days after creation. Once expired it is inaccessible unless upgraded; Render provides a 14-day grace period to upgrade before deleting the database. It is not durable, indefinite free storage.
- Render's free resources are subject to account usage limits and are documented as unsuitable for production. The Blueprint itself provisions no paid service, disk, SMTP provider, LiveKit service, or other paid add-on. Staying within free-tier usage may allow a $0 demo during the database's availability period, but a durable, production-ready deployment is not genuinely zero-cost with this configuration.
- To retain uploads/evidence and database data, select persistent storage and a non-expiring database plan (or configure suitable external storage/database); those options can incur charges.

---

### Method B: Manual Service Creation on Render (optional)

The settings below describe a disk-backed deployment and may incur charges. To manually reproduce the free Blueprint instead, choose free plans, omit the disk, and use `/tmp/aisafeguard/uploads` and `/tmp/aisafeguard/models`, accepting the data-loss limitations above.

#### 1. Create the PostgreSQL Database
- Click **New +** -> **PostgreSQL**.
- Name: `aisafeguard-db`
- Database: `safeguard`
- User: `safeguard`
- Plan: Choose a non-expiring plan for durable use; this is not the free Blueprint configuration. Confirm current prices and retention.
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
- Add a persistent disk mounted at `/var/data` (the Blueprint provisions 10 GB).
- Add Environment Variables:
  | Key | Value / Instructions |
  |---|---|
  | `SECRET_KEY` | Generate a 64-character hex string (e.g. `python -c "import secrets; print(secrets.token_hex(32))"`) |
  | `DATABASE_URL` | Paste your Render PostgreSQL **Internal Database URL** (`postgres://` is normalized for psycopg) |
  | `CORS_ORIGINS` | The deployed frontend origin only, e.g. `https://aisafeguard-web.onrender.com` |
  | `UPLOADS_DIR` | `/var/data/uploads` |
  | `AISAFEGUARD_MODEL_CACHE` | `/var/data/models` |
  | `PYTHON_VERSION` | `3.12.0` |
  | `APP_ENV` | `production` |
  | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, `SMTP_USE_TLS` | Configure in Render to enable password reset email delivery |
  | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Optional; only needed for LiveKit WebRTC camera publishing |
- Click **Create Web Service**.

#### 3. Create the Frontend Static Site
- Click **New +** -> **Static Site**.
- Connect your repository.
- Configure:
  | Setting | Value |
  |---|---|
  | **Name** | `aisafeguard-web` |
  | **Root Directory** | `frontend` |
  | **Build Command** | `npm ci && npm run build` |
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

## Deployment Notes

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
6. **Database initialization**:
   Database tables are created on startup and the application's PPE types are seeded if absent. This is not a versioned migration system; take a database backup before schema upgrades.

The checked-in Blueprint has no persistent disk and points `UPLOADS_DIR` and `AISAFEGUARD_MODEL_CACHE` to temporary paths. The app requires PostgreSQL and an explicit `UPLOADS_DIR` in production; setting that path does not make it persistent. Uploaded media is not exposed through a public static directory; violation evidence is served through an organization-authenticated API route. On the free Blueprint, the database and evidence files have different lifetimes: the files disappear on service restart/spin-down/redeploy, while the database expires after 30 days.

---

## API Endpoints Reference

| Method | Endpoint | Description | Auth Required |
|---|---|---|---|
| `GET` | `/api/health` | System and database connectivity check | No |
| `GET` | `/api/auth/status` | Checks whether any user accounts exist | No |
| `POST` | `/api/auth/register` | Creates a new organization and its initial admin user | No |
| `POST` | `/api/auth/login` | Authenticates with email & password, returns JWT | No |
| `GET` | `/api/auth/me` | Returns current user profile | Yes (Bearer Token) |
| `GET` | `/api/dashboard/summary` | Returns aggregated metrics, trends, and charts | Yes (Bearer Token) |

Interactive Swagger documentation is available at **`/docs`** and ReDoc at **`/redoc`**.

---

## Database Models

The SQLAlchemy schema defines organizations, users, password-reset tokens, locations, cameras, PPE types, safety rules, detection events, violations, alerts and assignments, notification settings/history, reports, restricted zones, and administrative audit logs. Camera and zone relationships are represented by `locations`, `cameras`, `safety_rules`, and `restricted_zones`; there is no worker identity registry.

---

## Operational Limitations

- The PPE model supports helmet/vest-related detection only; it is not a safety certification and requires human review.
- Camera support depends on the source protocol, network reachability, and camera/device permissions. A saved camera is not considered online until recent frames are received.
- LiveKit is optional. It requires separately provisioned LiveKit credentials; physical cameras, remote networks, and hardware-specific streams must be tested in the deployment environment.
- The free Blueprint's local media and model cache are ephemeral, not persistent storage. The free PostgreSQL database is limited to 1 GB and expires after 30 days; none of these free resources are durable production storage.
- The app creates database tables on startup rather than applying versioned migrations. Back up the database before deploying schema changes.
- Camera frame buffers, mobile pairing tokens, and in-progress video-analysis task state are process-local. The Blueprint is configured for one backend instance; horizontal scaling requires shared state/storage and coordinated workers.
- SMTP and LiveKit are optional and are not configured by the free Blueprint. Password-recovery email and LiveKit WebRTC publishing require separately configured services/credentials.
- The free Blueprint is intended for evaluation only. Check Render's current free-tier quotas and limitations before deploying; choose paid or external persistent services if the application needs durable data or reliable availability.

## Backend Regression Tests

From the `backend` directory with the project dependencies installed, run:

```shell
python -m unittest discover -s tests -v
```
