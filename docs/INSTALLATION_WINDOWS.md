# Windows Installation & VS Code Setup Guide

## 1. Prerequisites
- **Python 3.12+** (installed and accessible from PowerShell)
- **Node.js 20+ / 24+** and `npm`
- **VS Code** (recommended extensions: *Python*, *ES7+ React/Redux*, *Tailwind CSS IntelliSense*)
- **Google Chrome** or **Microsoft Edge** (for Web Bluetooth support)

> **Windows PowerShell Note:** If Windows execution policy blocks `npm.ps1`, run `npm.cmd` (or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once).

---

## 2. Configure Environment File
From the `aquasense/` root folder:
```powershell
Copy-Item .env.example .env
```
Review `.env`:
- `AQUASENSE_ALLOWED_ORIGINS` controls CORS origins (defaults include `http://localhost:5173`).
- Leave `AQUASENSE_ADMIN_TOKEN` blank for local home LAN use, or set a secret if exposing remotely.

---

## 3. Install & Start Backend (FastAPI + SQLite)
```powershell
cd aquasense\backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

On first start, the SQLite database initializes automatically at `backend/data/aquasense.db` with all 8 tables, indexes, default tank configuration (`100 cm` height, `25 cm` offset, `1000 L` capacity), and device `AQUASENSE_001`.

Verify backend health in a browser: `http://localhost:8000/api/health`

---

## 4. Install & Start Frontend (React + Vite)
Open a second VS Code terminal:
```powershell
cd aquasense\frontend
npm.cmd install
npm.cmd run dev
```

Open `http://localhost:5173` in Chrome or Edge.

---

## 5. Run Production Build & Automated Tests
```powershell
# Backend pytest suite
cd aquasense\backend
.\.venv\Scripts\python.exe -m pytest -v

# Frontend Vitest + production Vite bundle
cd ..\frontend
npm.cmd run test
npm.cmd run build
```

To preview the production PWA build:
```powershell
cd aquasense\frontend
npm.cmd run preview
```
