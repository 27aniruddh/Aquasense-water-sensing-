"""Telemetry ingestion, history queries, analytics, CSV export, and clearing."""

from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse

from ..calculator import compute_analytics_summary, parse_iso
from ..config import settings
from ..database import db
from ..models import AnalyticsSummaryOut, ReadingIngest, ReadingOut
from ..services import (
    extract_bearer_or_device_token,
    get_or_create_tank_and_cal,
    ingest_reading_transaction,
    reading_row_to_out,
    verify_admin_header,
    verify_device_credentials,
)
from ..ws_manager import ws_manager

router = APIRouter(prefix="/api/readings", tags=["readings"])


def _compute_range_bounds(
    range_key: str, start: Optional[str], end: Optional[str]
) -> tuple[Optional[str], Optional[str]]:
    now = datetime.now(timezone.utc)
    if range_key == "live":
        cutoff = now - timedelta(minutes=15)
        return cutoff.isoformat(timespec="seconds").replace("+00:00", "Z"), None
    if range_key == "10m":
        return (now - timedelta(minutes=10)).isoformat(timespec="seconds").replace("+00:00", "Z"), None
    if range_key == "1h":
        return (now - timedelta(hours=1)).isoformat(timespec="seconds").replace("+00:00", "Z"), None
    if range_key == "24h":
        return (now - timedelta(hours=24)).isoformat(timespec="seconds").replace("+00:00", "Z"), None
    if range_key == "7d":
        return (now - timedelta(days=7)).isoformat(timespec="seconds").replace("+00:00", "Z"), None
    if range_key == "30d":
        return (now - timedelta(days=30)).isoformat(timespec="seconds").replace("+00:00", "Z"), None
    if range_key == "custom":
        return start, end
    return None, None


@router.post("", response_model=dict, status_code=status.HTTP_201_CREATED)
async def ingest_reading(
    payload: ReadingIngest,
    request: Request,
    token: Optional[str] = Depends(extract_bearer_or_device_token),
) -> dict:
    """Primary authenticated endpoint for ESP32 Wi-Fi HTTP POST telemetry."""
    with db.connect() as conn:
        verify_device_credentials(conn, payload.device_id, token)

    client_ip = request.client.host if request.client else None
    reading_out, new_alerts, sync_cfg, is_duplicate = ingest_reading_transaction(
        payload, client_ip=client_ip
    )
    await ws_manager.broadcast("reading", reading_out.model_dump())
    for alert in new_alerts:
        await ws_manager.broadcast("alert", alert)

    return {
        "reading": reading_out.model_dump(),
        "alerts_triggered": len(new_alerts),
        "deduplicated": is_duplicate,
        "config_sync": sync_cfg,
    }


@router.post("/serial-bridge", dependencies=[Depends(verify_admin_header)])
async def ingest_serial_reading(payload: ReadingIngest) -> dict:
    if payload.connection_type.value != "serial":
        raise HTTPException(status_code=400, detail="Expected USB serial telemetry.")
    return await broadcast_browser_reading(payload)


@router.post("/ble-bridge", response_model=dict, dependencies=[Depends(verify_admin_header)])
async def ingest_ble_bridge_reading(payload: ReadingIngest) -> dict:
    """Persist BLE telemetry received by the browser Web Bluetooth client."""
    if payload.connection_type.value != "ble":
        raise HTTPException(
            status_code=400,
            detail="BLE bridge only accepts readings with connection_type='ble'.",
        )
    return await broadcast_browser_reading(payload)


async def broadcast_browser_reading(payload: ReadingIngest) -> dict:
    reading, alerts, sync, duplicate = ingest_reading_transaction(payload)
    await ws_manager.broadcast("reading", reading.model_dump())
    for alert in alerts:
        await ws_manager.broadcast("alert", alert)
    return {"reading": reading.model_dump(), "alerts_triggered": len(alerts),
            "deduplicated": duplicate, "config_sync": sync}


@router.get("/latest/{device_id}", dependencies=[Depends(verify_admin_header)])
def get_latest_reading(device_id: str) -> dict:
    with db.connect() as conn:
        device = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (device_id,)
        ).fetchone()
        if not device:
            raise HTTPException(status_code=404, detail="Device not found.")
        tank, _ = get_or_create_tank_and_cal(conn, device_id)
        capacity = float(tank["total_capacity_liters"])

        latest_row = conn.execute(
            "SELECT * FROM sensor_readings WHERE device_id = ? ORDER BY id DESC LIMIT 1",
            (device_id,),
        ).fetchone()
        last_valid_row = conn.execute(
            """
            SELECT * FROM sensor_readings
            WHERE device_id = ? AND sensor_valid = 1
            ORDER BY id DESC LIMIT 1
            """,
            (device_id,),
        ).fetchone()

    now_dt = datetime.now(timezone.utc)
    stale_seconds = settings.stale_timeout_seconds

    latest_out: Optional[ReadingOut] = None
    last_valid_out: Optional[ReadingOut] = None

    if latest_row:
        elapsed = (now_dt - parse_iso(latest_row["timestamp"])).total_seconds()
        is_stale = elapsed > stale_seconds or device["status"] != "connected"
        latest_out = reading_row_to_out(latest_row, capacity, is_stale=is_stale)

    if last_valid_row:
        elapsed_v = (now_dt - parse_iso(last_valid_row["timestamp"])).total_seconds()
        is_stale_v = elapsed_v > stale_seconds or device["status"] != "connected"
        last_valid_out = reading_row_to_out(last_valid_row, capacity, is_stale=is_stale_v)

    return {
        "device_status": device["status"],
        "last_seen": device["last_seen"],
        "latest": latest_out.model_dump() if latest_out else None,
        "last_valid": last_valid_out.model_dump() if last_valid_out else None,
    }


@router.get(
    "/history/{device_id}",
    response_model=list[ReadingOut],
    dependencies=[Depends(verify_admin_header)],
)
def get_reading_history(
    device_id: str,
    range_key: Literal["live", "10m", "1h", "24h", "7d", "30d", "custom", "all"] = Query(
        default="24h", alias="range"
    ),
    start: Optional[str] = None,
    end: Optional[str] = None,
    limit: int = Query(default=500, ge=1, le=5000),
) -> list[ReadingOut]:
    start_ts, end_ts = _compute_range_bounds(range_key, start, end)
    with db.connect() as conn:
        tank, _ = get_or_create_tank_and_cal(conn, device_id)
        capacity = float(tank["total_capacity_liters"])
        clauses = ["device_id = ?"]
        params: list = [device_id]
        if start_ts:
            clauses.append("timestamp >= ?")
            params.append(start_ts)
        if end_ts:
            clauses.append("timestamp <= ?")
            params.append(end_ts)
        where_sql = " AND ".join(clauses)
        rows = conn.execute(
            f"SELECT * FROM sensor_readings WHERE {where_sql} ORDER BY id DESC LIMIT ?",
            (*params, limit),
        ).fetchall()

    return [reading_row_to_out(r, capacity) for r in reversed(rows)]


@router.get(
    "/analytics/{device_id}",
    response_model=AnalyticsSummaryOut,
    dependencies=[Depends(verify_admin_header)],
)
def get_analytics(
    device_id: str,
    range_key: Literal["live", "10m", "1h", "24h", "7d", "30d", "custom", "all"] = Query(
        default="24h", alias="range"
    ),
    start: Optional[str] = None,
    end: Optional[str] = None,
) -> AnalyticsSummaryOut:
    start_ts, end_ts = _compute_range_bounds(range_key, start, end)
    with db.connect() as conn:
        tank, _ = get_or_create_tank_and_cal(conn, device_id)
        capacity = float(tank["total_capacity_liters"])
        interval_sec = max(2, int(tank["sampling_interval_ms"]) // 1000)
        gap_threshold = max(120, interval_sec * 12)
        clauses = ["device_id = ?"]
        params: list = [device_id]
        if start_ts:
            clauses.append("timestamp >= ?")
            params.append(start_ts)
        if end_ts:
            clauses.append("timestamp <= ?")
            params.append(end_ts)
        where_sql = " AND ".join(clauses)
        rows = conn.execute(
            f"SELECT * FROM sensor_readings WHERE {where_sql} ORDER BY timestamp ASC, id ASC LIMIT 5000",
            params,
        ).fetchall()

    return compute_analytics_summary(
        device_id=device_id,
        range_label=range_key,
        rows=[dict(r) for r in rows],
        total_capacity_liters=capacity,
        gap_threshold_seconds=gap_threshold,
    )


@router.get("/export/csv/{device_id}", dependencies=[Depends(verify_admin_header)])
def export_csv(
    device_id: str,
    range_key: Literal["live", "10m", "1h", "24h", "7d", "30d", "custom", "all"] = Query(
        default="30d", alias="range"
    ),
    start: Optional[str] = None,
    end: Optional[str] = None,
) -> StreamingResponse:
    start_ts, end_ts = _compute_range_bounds(range_key, start, end)
    with db.connect() as conn:
        clauses = ["device_id = ?"]
        params: list = [device_id]
        if start_ts:
            clauses.append("timestamp >= ?")
            params.append(start_ts)
        if end_ts:
            clauses.append("timestamp <= ?")
            params.append(end_ts)
        where_sql = " AND ".join(clauses)
        rows = conn.execute(
            f"SELECT * FROM sensor_readings WHERE {where_sql} ORDER BY id ASC",
            params,
        ).fetchall()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "device_id",
            "timestamp",
            "sensor_type",
            "raw_distance_cm",
            "distance_cm",
            "water_height_cm",
            "water_percentage",
            "water_volume_liters",
            "remaining_capacity_liters",
            "sensor_valid",
            "sensor_status",
            "error_reason",
            "connection_type",
            "wifi_rssi",
            "uptime_seconds",
        ]
    )
    for r in rows:
        writer.writerow(
            [
                r["id"],
                r["device_id"],
                r["timestamp"],
                r["sensor_type"],
                r["raw_distance_cm"],
                r["distance_cm"],
                r["water_height_cm"],
                r["water_percentage"],
                r["water_volume_liters"],
                r["remaining_capacity_liters"],
                bool(r["sensor_valid"]),
                r["sensor_status"],
                r["error_reason"] or "",
                r["connection_type"],
                r["wifi_rssi"],
                r["uptime_seconds"],
            ]
        )

    buf.seek(0)
    filename = f"aquasense_{device_id}_{range_key}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.delete("/history/{device_id}", dependencies=[Depends(verify_admin_header)])
def clear_reading_history(device_id: str, confirm: bool = Query(default=False)) -> dict:
    if not confirm:
        raise HTTPException(
            status_code=400,
            detail="History deletion requires confirm=true.",
        )
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM sensor_readings WHERE device_id = ?", (device_id,))
    return {"deleted_rows": cur.rowcount, "device_id": device_id}
