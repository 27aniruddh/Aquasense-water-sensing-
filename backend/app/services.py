"""Shared authentication, telemetry ingestion, and configuration services."""

from __future__ import annotations

import hashlib
import hmac
import json
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Header, HTTPException, status

from .alerts import evaluate_alerts_for_reading
from .calculator import evaluate_sensor_reading, parse_iso
from .config import settings
from .database import db, hash_token, utc_now_iso
from .models import (
    CustomCalibrationPoint,
    ReadingIngest,
    ReadingOut,
    SENSOR_PROFILES,
    SensorType,
    TankConfigOut,
)


def verify_admin_header(
    x_admin_token: Optional[str] = Header(default=None),
    authorization: Optional[str] = Header(default=None),
) -> None:
    """Enforce optional AQUASENSE_ADMIN_TOKEN if configured for remote deployments."""
    if not settings.admin_token:
        return
    token = x_admin_token
    if not token and authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    if not token or not hmac.compare_digest(token, settings.admin_token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing admin authentication token.",
        )


def verify_device_credentials(conn: sqlite3.Connection, device_id: str, token: Optional[str]) -> sqlite3.Row:
    """Validate ESP32 device token against hashed token stored in SQLite."""
    row = conn.execute("SELECT * FROM devices WHERE device_id = ?", (device_id,)).fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device '{device_id}' is not registered.",
        )
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing device authentication token (X-Device-Token or Bearer token).",
        )
    if not hmac.compare_digest(hash_token(token), row["token_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid device authentication token.",
        )
    return row


def extract_bearer_or_device_token(
    x_device_token: Optional[str] = Header(default=None),
    authorization: Optional[str] = Header(default=None),
) -> Optional[str]:
    if x_device_token:
        return x_device_token.strip()
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


def get_or_create_tank_and_cal(
    conn: sqlite3.Connection, device_id: str
) -> tuple[sqlite3.Row, sqlite3.Row]:
    now = utc_now_iso()
    tank = conn.execute(
        "SELECT * FROM tank_configuration WHERE device_id = ?", (device_id,)
    ).fetchone()
    if not tank:
        profile = SENSOR_PROFILES[SensorType.AJ_SR04M.value]
        conn.execute(
            """
            INSERT INTO tank_configuration (
                device_id, tank_name, tank_shape, sensor_type,
                tank_height_cm, tank_width_cm, tank_length_cm, tank_diameter_cm,
                total_capacity_liters, sensor_offset_cm,
                min_measurable_cm, max_measurable_cm, blind_zone_cm,
                sampling_interval_ms, median_window, ema_enabled, ema_alpha,
                custom_table_json, updated_at
            ) VALUES (?, 'Water Tank', 'cylindrical', 'AJ-SR04M', 100.0, 100.0, 100.0, 112.84, 1000.0, 25.0, ?, 150.0, ?, 2000, 5, 1, 0.35, '[]', ?)
            """,
            (
                device_id,
                float(profile["rated_min_cm"]),
                float(profile["default_blind_zone_cm"]),
                now,
            ),
        )
        tank = conn.execute(
            "SELECT * FROM tank_configuration WHERE device_id = ?", (device_id,)
        ).fetchone()

    cal = conn.execute(
        "SELECT * FROM calibration_settings WHERE device_id = ?", (device_id,)
    ).fetchone()
    if not cal:
        conn.execute(
            """
            INSERT INTO calibration_settings (
                device_id, empty_distance_cm, full_distance_cm,
                last_calibrated_at, calibration_valid, calibration_note, updated_at
            ) VALUES (?, 125.0, 25.0, ?, 1, 'Default configuration', ?)
            """,
            (device_id, now, now),
        )
        cal = conn.execute(
            "SELECT * FROM calibration_settings WHERE device_id = ?", (device_id,)
        ).fetchone()

    return tank, cal


def row_to_tank_config_out(tank: sqlite3.Row, cal: sqlite3.Row) -> TankConfigOut:
    raw_table = json.loads(tank["custom_table_json"] or "[]")
    custom_table = [CustomCalibrationPoint(**pt) for pt in raw_table]
    return TankConfigOut(
        device_id=tank["device_id"],
        tank_name=tank["tank_name"],
        tank_shape=tank["tank_shape"],
        sensor_type=tank["sensor_type"],
        tank_height_cm=float(tank["tank_height_cm"]),
        tank_width_cm=float(tank["tank_width_cm"]),
        tank_length_cm=float(tank["tank_length_cm"]),
        tank_diameter_cm=float(tank["tank_diameter_cm"]),
        total_capacity_liters=float(tank["total_capacity_liters"]),
        sensor_offset_cm=float(tank["sensor_offset_cm"]),
        min_measurable_cm=float(tank["min_measurable_cm"]),
        max_measurable_cm=float(tank["max_measurable_cm"]),
        blind_zone_cm=float(tank["blind_zone_cm"]),
        sampling_interval_ms=int(tank["sampling_interval_ms"]),
        median_window=int(tank["median_window"]),
        ema_enabled=bool(tank["ema_enabled"]),
        ema_alpha=float(tank["ema_alpha"]),
        custom_table=custom_table,
        empty_distance_cm=float(cal["empty_distance_cm"]),
        full_distance_cm=float(cal["full_distance_cm"]),
        calibration_valid=bool(cal["calibration_valid"]),
        calibration_note=cal["calibration_note"],
        last_calibrated_at=cal["last_calibrated_at"],
        updated_at=tank["updated_at"],
    )


def build_esp32_sync_payload(tank: sqlite3.Row, cal: sqlite3.Row) -> dict:
    """Compact config synchronization payload understood by ESP32 firmware."""
    return {
        "type": "config_sync",
        "device_id": tank["device_id"],
        "sensor_type": tank["sensor_type"],
        "tank_shape": tank["tank_shape"],
        "total_capacity_liters": float(tank["total_capacity_liters"]),
        "empty_distance_cm": float(cal["empty_distance_cm"]),
        "full_distance_cm": float(cal["full_distance_cm"]),
        "blind_zone_cm": float(tank["blind_zone_cm"]),
        "min_measurable_cm": float(tank["min_measurable_cm"]),
        "max_measurable_cm": float(tank["max_measurable_cm"]),
        "sampling_interval_ms": int(tank["sampling_interval_ms"]),
        "median_window": int(tank["median_window"]),
    }


def ingest_reading_transaction(
    payload: ReadingIngest, client_ip: Optional[str] = None
) -> tuple[ReadingOut, list[dict], dict, bool]:
    """Validate, filter, deduplicate, persist, and evaluate alerts for one sensor packet."""
    now = utc_now_iso()

    with db.connect() as conn:
        device = conn.execute(
            "SELECT * FROM devices WHERE device_id = ?", (payload.device_id,)
        ).fetchone()
        if not device:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Device '{payload.device_id}' is not registered.",
            )

        tank, cal = get_or_create_tank_and_cal(conn, payload.device_id)
        custom_table = [
            CustomCalibrationPoint(**pt)
            for pt in json.loads(tank["custom_table_json"] or "[]")
        ]

        # Recent valid raw distances & latest EMA for smoothing
        recent_rows = conn.execute(
            """
            SELECT raw_distance_cm, distance_cm, ema_distance_cm
            FROM sensor_readings
            WHERE device_id = ? AND sensor_valid = 1 AND distance_cm IS NOT NULL
            ORDER BY id DESC LIMIT ?
            """,
            (payload.device_id, max(1, int(tank["median_window"]) - 1)),
        ).fetchall()

        recent_valid_distances = [
            float(r["raw_distance_cm"] if r["raw_distance_cm"] is not None else r["distance_cm"])
            for r in reversed(recent_rows)
        ]
        prev_ema = (
            float(recent_rows[0]["ema_distance_cm"])
            if recent_rows and recent_rows[0]["ema_distance_cm"] is not None
            else None
        )

        # Firmware can send distance_cm or raw_distance_cm
        measured_raw = (
            payload.raw_distance_cm if payload.raw_distance_cm is not None else payload.distance_cm
        )
        effective_sensor_type = tank["sensor_type"] or payload.sensor_type.value

        channels = (payload.distance_1_cm, payload.distance_2_cm)
        if any(value is not None for value in channels):
            profile = SENSOR_PROFILES[effective_sensor_type]
            minimum = max(float(profile["rated_min_cm"]), tank["blind_zone_cm"], tank["min_measurable_cm"])
            maximum = min(float(profile["rated_max_cm"]), tank["max_measurable_cm"])
            usable = [d for d in channels if d is not None and minimum <= d <= maximum]
            measured_raw = sum(usable) / len(usable) if usable else None

        evaluated = evaluate_sensor_reading(
            raw_distance_cm=measured_raw,
            sensor_reported_valid=payload.sensor_valid,
            sensor_reported_status=payload.sensor_status,
            sensor_type=effective_sensor_type,
            tank_shape=tank["tank_shape"],
            total_capacity_liters=float(tank["total_capacity_liters"]),
            empty_distance_cm=float(cal["empty_distance_cm"]),
            full_distance_cm=float(cal["full_distance_cm"]),
            min_measurable_cm=float(tank["min_measurable_cm"]),
            max_measurable_cm=float(tank["max_measurable_cm"]),
            blind_zone_cm=float(tank["blind_zone_cm"]),
            median_window=int(tank["median_window"]),
            ema_enabled=bool(tank["ema_enabled"]),
            ema_alpha=float(tank["ema_alpha"]),
            custom_table=custom_table,
            recent_valid_distances=recent_valid_distances,
            prev_ema_distance=prev_ema,
            error_reason=payload.error_reason,
        )

        # Update device presence & connection log
        was_disconnected = device["status"] != "connected"
        ip_to_save = client_ip or device["ip_address"]
        conn.execute(
            """
            UPDATE devices
            SET status = 'connected',
                last_seen = ?,
                last_rssi = COALESCE(?, last_rssi),
                uptime_seconds = COALESCE(?, uptime_seconds),
                connection_type = ?,
                ip_address = COALESCE(?, ip_address),
                updated_at = ?
            WHERE device_id = ?
            """,
            (
                now,
                payload.wifi_rssi,
                payload.uptime_seconds,
                payload.connection_type.value,
                ip_to_save if payload.connection_type.value in ("wifi", "http", "websocket") else None,
                now,
                payload.device_id,
            ),
        )
        if was_disconnected:
            conn.execute(
                """
                INSERT INTO connection_history (
                    device_id, connection_type, event, detail, ip_address, wifi_rssi, timestamp
                ) VALUES (?, ?, 'connected', ?, ?, ?, ?)
                """,
                (
                    payload.device_id,
                    payload.connection_type.value,
                    f"Device connected over {payload.connection_type.value.upper()}",
                    ip_to_save,
                    payload.wifi_rssi,
                    now,
                ),
            )

        # Deduplication guard (same device, same uptime, same raw distance & status within 5s)
        dedup_seed = f"{payload.device_id}|{payload.uptime_seconds}|{measured_raw}|{evaluated.sensor_status}"
        dedup_seed += f"|{channels}|{payload.ph}|{payload.ph_mv}"
        dedup_hash = hashlib.sha256(dedup_seed.encode("utf-8")).hexdigest()[:24]
        is_duplicate = False
        if payload.uptime_seconds is not None:
            cutoff = (datetime.now(timezone.utc) - timedelta(seconds=5)).isoformat(timespec="seconds").replace("+00:00", "Z")
            dup = conn.execute(
                """
                SELECT id FROM sensor_readings
                WHERE device_id = ? AND dedup_hash = ? AND timestamp >= ?
                LIMIT 1
                """,
                (payload.device_id, dedup_hash, cutoff),
            ).fetchone()
            if dup:
                is_duplicate = True

        reading_id: Optional[int] = None
        if payload.persist and not is_duplicate:
            cur = conn.execute(
                """
                INSERT INTO sensor_readings (
                    device_id, timestamp, sensor_type,
                    raw_distance_cm, distance_cm, ema_distance_cm,
                    water_height_cm, water_percentage, water_volume_liters,
                    remaining_capacity_liters, sensor_valid, sensor_status,
                    error_reason, connection_type, wifi_rssi, uptime_seconds,
                    is_stale, dedup_hash, distance_1_cm, distance_2_cm, ph, ph_mv
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
                """,
                (
                    payload.device_id,
                    now,
                    effective_sensor_type,
                    evaluated.raw_distance_cm,
                    evaluated.distance_cm,
                    evaluated.ema_distance_cm,
                    evaluated.water_height_cm,
                    evaluated.water_percentage,
                    evaluated.water_volume_liters,
                    evaluated.remaining_capacity_liters,
                    1 if evaluated.sensor_valid else 0,
                    evaluated.sensor_status,
                    evaluated.error_reason,
                    payload.connection_type.value,
                    payload.wifi_rssi,
                    payload.uptime_seconds,
                    dedup_hash, *channels, payload.ph, payload.ph_mv,
                ),
            )
            reading_id = int(cur.lastrowid)

        new_alerts = evaluate_alerts_for_reading(
            conn,
            payload.device_id,
            evaluated,
            now,
            dual_sensor_values=(payload.distance_1_cm, payload.distance_2_cm),
            current_reading_id=reading_id,
            include_current_sensor_sample=not is_duplicate,
        )
        sync_cfg = build_esp32_sync_payload(tank, cal)

    reading_out = ReadingOut(
        id=reading_id,
        distance_1_cm=payload.distance_1_cm,
        distance_2_cm=payload.distance_2_cm,
        ph=payload.ph,
        ph_mv=payload.ph_mv,
        device_id=payload.device_id,
        timestamp=now,
        sensor_type=effective_sensor_type,
        distance_cm=evaluated.distance_cm,
        raw_distance_cm=evaluated.raw_distance_cm,
        ema_distance_cm=evaluated.ema_distance_cm,
        water_height_cm=evaluated.water_height_cm,
        water_percentage=evaluated.water_percentage,
        water_volume_liters=evaluated.water_volume_liters,
        remaining_capacity_liters=evaluated.remaining_capacity_liters,
        total_capacity_liters=float(tank["total_capacity_liters"]),
        sensor_valid=evaluated.sensor_valid,
        sensor_status=evaluated.sensor_status,
        error_reason=evaluated.error_reason,
        status_label=evaluated.status_label,
        status_color=evaluated.status_color,
        blind_zone_warning=evaluated.blind_zone_warning,
        possible_overflow=evaluated.possible_overflow,
        connection_type=payload.connection_type.value,
        wifi_rssi=payload.wifi_rssi,
        uptime_seconds=payload.uptime_seconds,
        is_stale=False,
    )
    return reading_out, new_alerts, sync_cfg, is_duplicate


def reading_row_to_out(
    row: sqlite3.Row, total_capacity_liters: float, is_stale: bool = False
) -> ReadingOut:
    from .calculator import classify_water_band

    pct = float(row["water_percentage"]) if row["water_percentage"] is not None else None
    if not bool(row["sensor_valid"]):
        if row["sensor_status"] == "blind_zone_violation":
            label, color = "Blind Zone", "orange"
        elif row["sensor_status"] == "out_of_range":
            label, color = "Out of Range", "red"
        elif row["sensor_status"] == "calibration_error":
            label, color = "Calibration Error", "red"
        else:
            label, color = "Sensor Fault", "slate"
    elif pct is not None:
        label, color = classify_water_band(pct)
    else:
        label, color = "Unknown", "slate"

    return ReadingOut(
        id=int(row["id"]),
        distance_1_cm=row["distance_1_cm"],
        distance_2_cm=row["distance_2_cm"],
        ph=row["ph"],
        ph_mv=row["ph_mv"],
        device_id=row["device_id"],
        timestamp=row["timestamp"],
        sensor_type=row["sensor_type"],
        distance_cm=row["distance_cm"],
        raw_distance_cm=row["raw_distance_cm"],
        ema_distance_cm=row["ema_distance_cm"],
        water_height_cm=row["water_height_cm"],
        water_percentage=pct,
        water_volume_liters=row["water_volume_liters"],
        remaining_capacity_liters=row["remaining_capacity_liters"],
        total_capacity_liters=total_capacity_liters,
        sensor_valid=bool(row["sensor_valid"]),
        sensor_status=row["sensor_status"],
        error_reason=row["error_reason"],
        status_label=label,
        status_color=color,
        blind_zone_warning=(row["sensor_status"] == "blind_zone_violation"),
        possible_overflow=bool(
            bool(row["sensor_valid"])
            and pct is not None
            and pct >= 100.0
        ),
        connection_type=row["connection_type"],
        wifi_rssi=row["wifi_rssi"],
        uptime_seconds=row["uptime_seconds"],
        is_stale=is_stale,
    )
