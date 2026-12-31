"""FastAPI entrypoint for AquaSense IoT water-level monitoring backend."""

from __future__ import annotations

import asyncio
import hmac
import json
import logging
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from .alerts import check_stale_devices
from .config import settings
from .database import db, hash_token, utc_now_iso
from .models import ReadingIngest
from .routes import alerts, devices, preferences, readings, tank
from .services import (
    build_esp32_sync_payload,
    get_or_create_tank_and_cal,
    ingest_reading_transaction,
)
from .ws_manager import ws_manager

logging.basicConfig(level=settings.log_level)
logger = logging.getLogger("aquasense")


async def _stale_watchdog_loop() -> None:
    """Periodically detect disconnected ESP32 devices and notify connected dashboards."""
    while True:
        try:
            await asyncio.sleep(5)
            triggered = check_stale_devices(settings.stale_timeout_seconds)
            for alert in triggered:
                await ws_manager.broadcast("alert", alert)
                await ws_manager.broadcast(
                    "device_status",
                    {
                        "device_id": alert["device_id"],
                        "status": "disconnected",
                        "stale": True,
                    },
                )
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.exception("Stale device watchdog error: %s", exc)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_db()
    logger.info("AquaSense SQLite database initialized at %s", db.db_path)
    watchdog_task = asyncio.create_task(_stale_watchdog_loop())
    try:
        yield
    finally:
        watchdog_task.cancel()
        try:
            await watchdog_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="AquaSense IoT Water Level Monitoring API",
    version="1.0.0",
    description="Real-time ESP32 & AJ-SR04M/HC-SR04 water level telemetry, calibration, analytics, and alerting.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(devices.router)
app.include_router(tank.router)
app.include_router(readings.router)
app.include_router(alerts.router)
app.include_router(preferences.router)


@app.get("/api/health")
def health_check() -> dict:
    with db.connect() as conn:
        device_count = conn.execute("SELECT COUNT(*) FROM devices").fetchone()[0]
        reading_count = conn.execute("SELECT COUNT(*) FROM sensor_readings").fetchone()[0]
    return {
        "status": "ok",
        "service": "aquasense-backend",
        "version": "1.0.0",
        "database_path": str(db.db_path),
        "devices_registered": int(device_count),
        "readings_stored": int(reading_count),
        "dashboard_ws_clients": len(ws_manager.dashboard_clients),
        "device_ws_clients": len(ws_manager.device_sockets),
        "timestamp": utc_now_iso(),
    }


@app.websocket("/ws/live")
async def dashboard_websocket(
    websocket: WebSocket, token: Optional[str] = Query(default=None)
) -> None:
    if settings.admin_token:
        header_token = websocket.headers.get("x-admin-token")
        candidate = token or header_token or ""
        if not candidate or not hmac.compare_digest(candidate, settings.admin_token):
            await websocket.close(code=4401)
            return

    await ws_manager.connect_dashboard(websocket)
    try:
        # Send immediate initial state snapshot
        snapshot_devices = devices.list_devices()
        primary_id = snapshot_devices[0].device_id if snapshot_devices else "AQUASENSE_001"
        latest_state = readings.get_latest_reading(primary_id)
        tank_cfg = tank.get_tank_config(primary_id)
        prefs = preferences.get_preferences()
        active_alerts = alerts.list_alerts(primary_id, active_only=True, limit=50)
        await websocket.send_text(
            json.dumps(
                {
                    "type": "snapshot",
                    "payload": {
                        "devices": [d.model_dump() for d in snapshot_devices],
                        "tank_config": tank_cfg.model_dump(),
                        "latest_state": latest_state,
                        "preferences": prefs.model_dump(),
                        "active_alerts": [a.model_dump() for a in active_alerts],
                    },
                }
            )
        )
        while True:
            raw_msg = await websocket.receive_text()
            if raw_msg.strip().lower() == "ping":
                await websocket.send_text(json.dumps({"type": "pong", "timestamp": utc_now_iso()}))
            else:
                try:
                    data = json.loads(raw_msg)
                    if data.get("type") == "ping":
                        await websocket.send_text(
                            json.dumps({"type": "pong", "timestamp": utc_now_iso()})
                        )
                except Exception:
                    pass
    except WebSocketDisconnect:
        await ws_manager.disconnect_dashboard(websocket)
    except Exception:
        await ws_manager.disconnect_dashboard(websocket)


@app.websocket("/ws/device/{device_id}")
async def esp32_device_websocket(
    websocket: WebSocket,
    device_id: str,
    token: Optional[str] = Query(default=None),
) -> None:
    """Dedicated authenticated WebSocket endpoint for ESP32 hardware telemetry."""
    auth_token = token or websocket.headers.get("x-device-token")
    if not auth_token:
        auth_hdr = websocket.headers.get("authorization", "")
        if auth_hdr.lower().startswith("bearer "):
            auth_token = auth_hdr[7:].strip()

    with db.connect() as conn:
        dev = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if not dev or not auth_token or not hmac.compare_digest(hash_token(auth_token), dev["token_hash"]):
            await websocket.close(code=4401)
            return
        tank_row, cal_row = get_or_create_tank_and_cal(conn, device_id)
        sync_payload = build_esp32_sync_payload(tank_row, cal_row)

    await websocket.accept()
    await ws_manager.register_device_socket(device_id, websocket)
    client_ip = websocket.client.host if websocket.client else None

    try:
        await websocket.send_text(json.dumps(sync_payload))
        while True:
            raw_text = await websocket.receive_text()
            try:
                body = json.loads(raw_text)
            except json.JSONDecodeError:
                await websocket.send_text(
                    json.dumps({"type": "error", "detail": "Invalid JSON payload"})
                )
                continue

            if body.get("type") == "ping":
                await websocket.send_text(
                    json.dumps({"type": "pong", "timestamp": utc_now_iso()})
                )
                continue

            body.setdefault("device_id", device_id)
            body.setdefault("connection_type", "wifi")
            try:
                reading_in = ReadingIngest(**body)
                reading_out, new_alerts, latest_sync, is_dup = ingest_reading_transaction(
                    reading_in, client_ip=client_ip
                )
            except HTTPException as exc:
                await websocket.send_text(
                    json.dumps({"type": "error", "detail": exc.detail})
                )
                continue
            except Exception as exc:
                await websocket.send_text(
                    json.dumps({"type": "error", "detail": str(exc)})
                )
                continue

            await ws_manager.broadcast("reading", reading_out.model_dump())
            for alert in new_alerts:
                await ws_manager.broadcast("alert", alert)

            await websocket.send_text(
                json.dumps(
                    {
                        "type": "ack",
                        "deduplicated": is_dup,
                        "water_percentage": reading_out.water_percentage,
                        "sensor_valid": reading_out.sensor_valid,
                        "config_sync": latest_sync,
                    }
                )
            )
    except WebSocketDisconnect:
        pass
    finally:
        await ws_manager.unregister_device_socket(device_id, websocket)
        now = utc_now_iso()
        with db.connect() as conn:
            conn.execute(
                "UPDATE devices SET status = 'disconnected', updated_at = ? WHERE device_id = ?",
                (now, device_id),
            )
            conn.execute(
                """
                INSERT INTO connection_history (
                    device_id, connection_type, event, detail, ip_address, timestamp
                ) VALUES (?, 'wifi', 'ws_disconnected', 'ESP32 WebSocket closed', ?, ?)
                """,
                (device_id, client_ip, now),
            )
        await ws_manager.broadcast(
            "device_status", {"device_id": device_id, "status": "disconnected"}
        )
