# AquaSense — Real-Time ESP32 Ultrasonic Water Level Monitor

AquaSense is a complete, production-ready IoT application for real-time water tank monitoring using an **ESP32 DevKit V1 (ESP32-WROOM-32)** and an **AJ-SR04M** waterproof ultrasonic sensor (with **HC-SR04** profile support).

It includes:
- **React + Vite + TypeScript + Tailwind CSS + Framer Motion + Recharts PWA Dashboard** with an interactive animated SVG water tank, ultrasonic sonar waves, light/dark modes, reduced-motion accessibility, fullscreen wall kiosk mode, and isolated Demo Simulation mode.
- **Python FastAPI + SQLite (WAL) Backend** with WebSocket live broadcasting, authenticated ESP32 ingestion (`HTTP POST` and `WebSocket`), automatic database initialization, median/EMA filtering, smart alert hysteresis/cooldown, analytics, and CSV/PDF export.
- **ESP32 Arduino Firmware** supporting Wi-Fi (upstream WebSocket + HTTP fallback + local HTTP/WS server + mDNS + SoftAP Captive Portal), Bluetooth Low Energy (GATT notifications with 20-byte chunk framing & reassembly), `Preferences` NVS persistence, and Serial CLI provisioning at 115200 baud.

The Render-hosted dashboard, tank data, and API are publicly accessible without a login. Do not use this deployment for confidential telemetry.

---

## Project Folder Structure

```text
aquasense/
├── .env.example
├── .gitignore
├── README.md
├── docs/
│   ├── ARDUINO_SETUP.md
│   ├── INSTALLATION_WINDOWS.md
│   ├── TROUBLESHOOTING.md
│   └── WIRING_DIAGRAM.md
├── firmware/
│   └── aquasense_esp32/
│       ├── aquasense_esp32.ino
│       ├── ble_transport.h
│       ├── config.h
│       ├── water_calc.h
│       └── ws_server.h
├── backend/
│   ├── requirements.txt
│   ├── pytest.ini
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── database.py
│   │   ├── models.py
│   │   ├── calculator.py
│   │   ├── alerts.py
│   │   ├── services.py
│   │   ├── ws_manager.py
│   │   └── routes/
│   │       ├── alerts.py
│   │       ├── devices.py
│   │       ├── preferences.py
│   │       ├── readings.py
│   │       └── tank.py
│   └── tests/
│       ├── test_alerts.py
│       ├── test_api.py
│       └── test_calculator.py
└── frontend/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── tailwind.config.js
    ├── index.html
    ├── public/
    │   ├── icon.svg
    │   ├── manifest.webmanifest
    │   └── sw.js
    ├── src/
    │   ├── App.tsx
    │   ├── main.tsx
    │   ├── index.css
    │   ├── context/AquaSenseContext.tsx
    │   ├── types/
    │   │   ├── aquasense.ts
    │   │   └── web-bluetooth.d.ts
    │   ├── utils/
    │   │   ├── api.ts
    │   │   ├── bleClient.ts
    │   │   ├── exportPdf.ts
    │   │   ├── sound.ts
    │   │   └── waterCalc.ts
    │   └── components/
    │       ├── layout/
    │       │   ├── Header.tsx
    │       │   ├── SetupWizard.tsx
    │       │   └── Sidebar.tsx
    │       ├── tank/
    │       │   └── AnimatedWaterTank.tsx
    │       └── dashboard/
    │           ├── AlertsView.tsx
    │           ├── AnalyticsView.tsx
    │           ├── DashboardView.tsx
    │           ├── DeviceConnectionView.tsx
    │           ├── HistoryView.tsx
    │           ├── LiveMonitoringView.tsx
    │           ├── MetricCard.tsx
    │           ├── SettingsView.tsx
    │           ├── TankConfigView.tsx
    │           └── ToastNotifications.tsx
    └── tests/
        └── waterCalc.test.ts
```

---

## Quick Start in VS Code (Windows)

Open two terminals in VS Code inside `aquasense/`:

**Terminal 1 — FastAPI Backend**
```powershell
cd backend
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

**Terminal 2 — React Frontend**
```powershell
cd frontend
npm.cmd run dev
```

Open `http://localhost:5173` in Chrome or Edge.

---

## Running Automated Tests

**Backend Tests (pytest):**
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

**Frontend Unit Tests & Production Build:**
```powershell
cd frontend
npm.cmd run test
npm.cmd run build
```

---

## Documentation Guides

- [Hardware Connection & Voltage Divider Diagram](docs/WIRING_DIAGRAM.md)
- [Windows Installation & VS Code Guide](docs/INSTALLATION_WINDOWS.md)
- [Arduino IDE Setup & ESP32 Firmware Upload](docs/ARDUINO_SETUP.md)
- [Troubleshooting Guide](docs/TROUBLESHOOTING.md)
