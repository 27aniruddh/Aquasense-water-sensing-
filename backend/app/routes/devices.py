"""Device management, credential issuance, Wi-Fi probing, and connection logs."""

from __future__ import annotations

import time
from typing import Optional

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Query, status

from ..database import db, generate_device_token, utc_now_iso
from ..models import (
    DeviceOut,
    DeviceRegisterRequest,
    DeviceTokenOut,
    DeviceUpdateRequest,
)
from ..services import (
    build_esp32_sync_payload,
    get_or_create_tank_and_cal,
    verify_admin_header,
)
from ..ws_manager import ws_manager

router = APIRouter(prefix="/api/devices", tags=["devices"], dependencies=[Depends(verify_admin_header)])


def _row_to_device_out(row) -> DeviceOut:
    return DeviceOut(
        device_id=row["device_id"],
        name=row["name"],
        token_hint=row["token_hint"],
        sensor_type=row["sensor_type"],
        ip_address=row["ip_address"],
        mdns_host=row["mdns_host"],
        ble_name=row["ble_name"],
        connection_type=row["connection_type"],
        polling_interval_ms=int(row["polling_interval_ms"]),
        is_active=bool(row["is_active"]),
        status=row["status"],
        last_seen=row["last_seen"],
        last_rssi=row["last_rssi"],
        uptime_seconds=row["uptime_seconds"],
        latency_ms=row["latency_ms"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


@router.get("", response_model=list[DeviceOut])
def list_devices() -> list[DeviceOut]:
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM devices ORDER BY id ASC").fetchall()
    return [_row_to_device_out(r) for r in rows]


@router.post("", response_model=dict, status_code=status.HTTP_201_CREATED)
def register_device(req: DeviceRegisterRequest) -> dict:
    now = utc_now_iso()
    raw_token, token_hash, token_hint = generate_device_token()
    with db.connect() as conn:
        exists = conn.execute(
            "SELECT id FROM devices WHERE device_id = ?", (req.device_id,)
        ).fetchone()
        if exists:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Device '{req.device_id}' already exists.",
            )
        conn.execute(
            """
            INSERT INTO devices (
                device_id, name, token_hash, token_hint, sensor_type,
                ip_address, mdns_host, ble_name, connection_type,
                polling_interval_ms, is_active, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'disconnected', ?, ?)
            """,
            (
                req.device_id,
                req.name,
                token_hash,
                token_hint,
                req.sensor_type.value,
                req.ip_address,
                req.mdns_host,
                req.ble_name,
                req.connection_type.value,
                req.polling_interval_ms,
                now,
                now,
            ),
        )
        get_or_create_tank_and_cal(conn, req.device_id)
        row = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (req.device_id,)
        ).fetchone()
    return {
        "device": _row_to_device_out(row).model_dump(),
        "token": raw_token,
    }


@router.patch("/{device_id}", response_model=DeviceOut)
def update_device(device_id: str, req: DeviceUpdateRequest) -> DeviceOut:
    now = utc_now_iso()
    with db.connect() as conn:
        existing = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Device not found.")
        conn.execute(
            """
            UPDATE devices
            SET name = COALESCE(?, name),
                sensor_type = COALESCE(?, sensor_type),
                ip_address = COALESCE(?, ip_address),
                mdns_host = COALESCE(?, mdns_host),
                ble_name = COALESCE(?, ble_name),
                connection_type = COALESCE(?, connection_type),
                polling_interval_ms = COALESCE(?, polling_interval_ms),
                updated_at = ?
            WHERE device_id = ?
            """,
            (
                req.name,
                req.sensor_type.value if req.sensor_type else None,
                req.ip_address,
                req.mdns_host,
                req.ble_name,
                req.connection_type.value if req.connection_type else None,
                req.polling_interval_ms,
                now,
                device_id,
            ),
        )
        row = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
    return _row_to_device_out(row)


@router.post("/{device_id}/token", response_model=DeviceTokenOut)
def rotate_device_token(device_id: str) -> DeviceTokenOut:
    now = utc_now_iso()
    raw_token, token_hash, token_hint = generate_device_token()
    with db.connect() as conn:
        existing = conn.execute(
            "SELECT id FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Device not found.")
        conn.execute(
            "UPDATE devices SET token_hash = ?, token_hint = ?, updated_at = ? WHERE device_id = ?",
            (token_hash, token_hint, now, device_id),
        )
    return DeviceTokenOut(
        device_id=device_id,
        token=raw_token,
        token_hint=token_hint,
        created_at=now,
    )


@router.post("/{device_id}/test-connection")
async def test_device_connection(
    device_id: str,
    target_host: Optional[str] = Body(default=None, embed=True),
) -> dict:
    """Probe the ESP32 local HTTP API (/api/status) and measure latency."""
    with db.connect() as conn:
        row = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Device not found.")
        host = (target_host or row["ip_address"] or row["mdns_host"] or "").strip()

    if not host:
        raise HTTPException(
            status_code=400,
            detail="No ESP32 IP address or mDNS hostname configured.",
        )

    clean_host = host.replace("http://", "").replace("https://", "").rstrip("/")
    url = f"http://{clean_host}/api/status"
    started = time.perf_counter()
    now = utc_now_iso()
    try:
        async with httpx.AsyncClient(timeout=3.5) as client:
            resp = await client.get(url)
        latency_ms = round((time.perf_counter() - started) * 1000.0, 1)
        if resp.status_code != 200:
            raise RuntimeError(f"ESP32 returned HTTP {resp.status_code}")
        data = resp.json()
        with db.connect() as conn:
            conn.execute(
                """
                UPDATE devices
                SET ip_address = ?, latency_ms = ?, updated_at = ?
                WHERE device_id = ?
                """,
                (clean_host, latency_ms, now, device_id),
            )
            conn.execute(
                """
                INSERT INTO connection_history (
                    device_id, connection_type, event, detail, ip_address, latency_ms, timestamp
                ) VALUES (?, 'wifi', 'probe_ok', ?, ?, ?, ?)
                """,
                (device_id, f"Probe succeeded ({latency_ms} ms)", clean_host, latency_ms, now),
            )
        return {
            "reachable": True,
            "host": clean_host,
            "latency_ms": latency_ms,
            "quality": "Excellent" if latency_ms < 40 else ("Good" if latency_ms < 120 else "Fair"),
            "device_status": data,
            "troubleshooting": [],
        }
    except Exception as exc:
        with db.connect() as conn:
            conn.execute(
                """
                INSERT INTO connection_history (
                    device_id, connection_type, event, detail, ip_address, timestamp
                ) VALUES (?, 'wifi', 'probe_failed', ?, ?, ?)
                """,
                (device_id, str(exc), clean_host, now),
            )
        return {
            "reachable": False,
            "host": clean_host,
            "latency_ms": None,
            "quality": "Unreachable",
            "error": str(exc),
            "troubleshooting": [
                "Verify the ESP32 and this server are on the same 2.4 GHz Wi-Fi subnet.",
                "Check the IP address printed in the Arduino Serial Monitor at 115200 baud.",
                "If using mDNS (aquasense.local), try the numeric IPv4 address instead.",
                "If no router is present, connect to the ESP32 setup AP 'AquaSense-Setup-XXXX' at 192.168.4.1.",
            ],
        }


@router.post("/{device_id}/connect")
async def connect_device(
    device_id: str,
    ip_address: Optional[str] = Body(default=None, embed=True),
    connection_type: str = Body(default="wifi", embed=True),
) -> dict:
    now = utc_now_iso()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Device not found.")
        target_ip = (ip_address or row["ip_address"] or "").strip() or None
        conn.execute(
            """
            UPDATE devices
            SET ip_address = COALESCE(?, ip_address),
                connection_type = ?,
                updated_at = ?
            WHERE device_id = ?
            """,
            (target_ip, connection_type, now, device_id),
        )
        conn.execute(
            """
            INSERT INTO connection_history (
                device_id, connection_type, event, detail, ip_address, timestamp
            ) VALUES (?, ?, 'connect_requested', ?, ?, ?)
            """,
            (
                device_id,
                connection_type,
                f"Dashboard requested {connection_type.upper()} connection",
                target_ip,
                now,
            ),
        )
        tank, cal = get_or_create_tank_and_cal(conn, device_id)
        sync_payload = build_esp32_sync_payload(tank, cal)

    pushed_ws = await ws_manager.send_to_device(device_id, sync_payload)
    await ws_manager.broadcast("device_status", {"device_id": device_id, "connection_type": connection_type})
    return {
        "ok": True,
        "device_id": device_id,
        "ip_address": target_ip,
        "pushed_over_ws": pushed_ws,
    }


@router.post("/{device_id}/disconnect")
async def disconnect_device(device_id: str) -> dict:
    now = utc_now_iso()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Device not found.")
        conn.execute(
            "UPDATE devices SET status = 'disconnected', updated_at = ? WHERE device_id = ?",
            (now, device_id),
        )
        conn.execute(
            """
            INSERT INTO connection_history (
                device_id, connection_type, event, detail, ip_address, timestamp
            ) VALUES (?, ?, 'manual_disconnect', 'Disconnected by user', ?, ?)
            """,
            (device_id, row["connection_type"], row["ip_address"], now),
        )
    await ws_manager.broadcast(
        "device_status",
        {"device_id": device_id, "status": "disconnected"},
    )
    return {"ok": True, "device_id": device_id, "status": "disconnected"}


@router.post("/{device_id}/push-config")
async def push_config_to_esp32(device_id: str) -> dict:
    with db.connect() as conn:
        device = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if not device:
            raise HTTPException(status_code=404, detail="Device not found.")
        tank, cal = get_or_create_tank_and_cal(conn, device_id)
        sync_payload = build_esp32_sync_payload(tank, cal)

    ws_sent = await ws_manager.send_to_device(device_id, sync_payload)
    http_sent = False
    host = device["ip_address"] or device["mdns_host"]
    if not ws_sent and host:
        clean_host = host.replace("http://", "").replace("https://", "").rstrip("/")
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.post(f"http://{clean_host}/api/config", json=sync_payload)
                http_sent = resp.status_code == 200
        except Exception:
            http_sent = False

    return {
        "device_id": device_id,
        "synced_over_ws": ws_sent,
        "synced_over_http": http_sent,
        "payload": sync_payload,
    }


@router.get("/{device_id}/connection-history")
def get_connection_history(
    device_id: str, limit: int = Query(default=50, ge=1, le=500)
) -> list[dict]:
    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT id, device_id, connection_type, event, detail, ip_address, latency_ms, wifi_rssi, timestamp
            FROM connection_history
            WHERE device_id = ?
            ORDER BY id DESC LIMIT ?
            """,
            (device_id, limit),
        ).fetchall()
    return [dict(r) for r in rows]
