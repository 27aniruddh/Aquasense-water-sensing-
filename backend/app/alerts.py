"""Smart alert engine with hysteresis, cooldown, rapid-loss detection, and watchdog checks."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from math import isfinite
from typing import Optional

from .calculator import EvaluatedReading, parse_iso
from .database import db, utc_now_iso
from .models import AlertThresholds

DUAL_SENSOR_DIFFERENCE_THRESHOLD_CM = 15.0
DUAL_SENSOR_DIFFERENCE_CLEAR_CM = 12.0
DUAL_SENSOR_CONSECUTIVE_SAMPLES = 3


def _load_thresholds(conn: sqlite3.Connection) -> tuple[AlertThresholds, bool]:
    row = conn.execute(
        "SELECT alert_thresholds_json, muted_until FROM user_preferences WHERE id = 1"
    ).fetchone()
    thresholds = AlertThresholds()
    is_muted = False
    if row:
        try:
            thresholds = AlertThresholds(**json.loads(row["alert_thresholds_json"]))
        except Exception:
            thresholds = AlertThresholds()
        if row["muted_until"]:
            try:
                is_muted = parse_iso(row["muted_until"]) > datetime.now(timezone.utc)
            except Exception:
                is_muted = False
    return thresholds, is_muted


def _trigger_or_keep_alert(
    conn: sqlite3.Connection,
    *,
    device_id: str,
    rule_key: str,
    title: str,
    message: str,
    severity: str,
    water_percentage: Optional[float],
    distance_cm: Optional[float],
    cooldown_seconds: int,
    is_muted: bool,
) -> Optional[dict]:
    now = utc_now_iso()
    now_dt = parse_iso(now)

    active = conn.execute(
        """
        SELECT id, triggered_at FROM alert_history
        WHERE device_id = ? AND rule_key = ? AND resolved_at IS NULL
        ORDER BY id DESC LIMIT 1
        """,
        (device_id, rule_key),
    ).fetchone()

    if active:
        # Already active and unresolved -> do not spam duplicate alert
        return None

    last_resolved = conn.execute(
        """
        SELECT triggered_at FROM alert_history
        WHERE device_id = ? AND rule_key = ?
        ORDER BY id DESC LIMIT 1
        """,
        (device_id, rule_key),
    ).fetchone()

    if last_resolved:
        elapsed = (now_dt - parse_iso(last_resolved["triggered_at"])).total_seconds()
        if elapsed < cooldown_seconds:
            return None

    cur = conn.execute(
        """
        INSERT INTO alert_history (
            device_id, rule_key, title, message, severity,
            water_percentage, distance_cm, acknowledged, triggered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
        """,
        (device_id, rule_key, title, message, severity, water_percentage, distance_cm, now),
    )
    alert_id = int(cur.lastrowid)

    if not is_muted:
        conn.execute(
            """
            INSERT INTO notifications (
                device_id, alert_id, title, message, severity, category, is_read, created_at
            ) VALUES (?, ?, ?, ?, ?, 'alert', 0, ?)
            """,
            (device_id, alert_id, title, message, severity, now),
        )

    return {
        "id": alert_id,
        "device_id": device_id,
        "rule_key": rule_key,
        "title": title,
        "message": message,
        "severity": severity,
        "water_percentage": water_percentage,
        "distance_cm": distance_cm,
        "acknowledged": False,
        "triggered_at": now,
    }


def _resolve_alert(conn: sqlite3.Connection, device_id: str, rule_key: str) -> None:
    now = utc_now_iso()
    conn.execute(
        """
        UPDATE alert_history
        SET resolved_at = ?
        WHERE device_id = ? AND rule_key = ? AND resolved_at IS NULL
        """,
        (now, device_id, rule_key),
    )


def _recent_dual_sensor_samples(
    conn: sqlite3.Connection,
    device_id: str,
    current_sensor_values: tuple[Optional[float], Optional[float]],
    current_reading_id: Optional[int],
    include_current_sample: bool,
) -> list[tuple[Optional[float], Optional[float]]]:
    if current_reading_id is None and not include_current_sample:
        return []

    if current_reading_id is not None:
        rows = conn.execute(
            """
            SELECT distance_1_cm, distance_2_cm
            FROM sensor_readings
            WHERE device_id = ? AND id <= ?
            ORDER BY id DESC LIMIT ?
            """,
            (device_id, current_reading_id, DUAL_SENSOR_CONSECUTIVE_SAMPLES),
        ).fetchall()
        return [(row["distance_1_cm"], row["distance_2_cm"]) for row in rows]

    prior_limit = DUAL_SENSOR_CONSECUTIVE_SAMPLES - 1
    rows = conn.execute(
        """
        SELECT distance_1_cm, distance_2_cm
        FROM sensor_readings
        WHERE device_id = ?
        ORDER BY id DESC LIMIT ?
        """,
        (device_id, prior_limit),
    ).fetchall()
    return [current_sensor_values, *[(row["distance_1_cm"], row["distance_2_cm"]) for row in rows]]


def _evaluate_dual_sensor_alerts(
    conn: sqlite3.Connection,
    device_id: str,
    current_sensor_values: tuple[Optional[float], Optional[float]],
    current_reading_id: Optional[int],
    include_current_sample: bool,
    water_percentage: Optional[float],
    distance_cm: Optional[float],
    cooldown_seconds: int,
    is_muted: bool,
) -> list[dict]:
    sensor_1, sensor_2 = current_sensor_values
    if sensor_1 is None and sensor_2 is None:
        return []

    samples = _recent_dual_sensor_samples(
        conn,
        device_id,
        current_sensor_values,
        current_reading_id,
        include_current_sample,
    )
    alerts: list[dict] = []

    if sensor_1 is None or sensor_2 is None:
        _resolve_alert(conn, device_id, "dual_sensor_disagreement")
        missing_sensor = 1 if sensor_1 is None else 2
        if len(samples) >= DUAL_SENSOR_CONSECUTIVE_SAMPLES and all(
            sample[missing_sensor - 1] is None
            and sample[2 - missing_sensor] is not None
            for sample in samples[:DUAL_SENSOR_CONSECUTIVE_SAMPLES]
        ):
            alert = _trigger_or_keep_alert(
                conn,
                device_id=device_id,
                rule_key="dual_sensor_missing",
                title=f"Sensor {missing_sensor} Not Reporting",
                message=f"Sensor {missing_sensor} has no reading for {DUAL_SENSOR_CONSECUTIVE_SAMPLES} consecutive samples. Check its wiring, alignment, and echo path.",
                severity="warning",
                water_percentage=water_percentage,
                distance_cm=distance_cm,
                cooldown_seconds=cooldown_seconds,
                is_muted=is_muted,
            )
            if alert:
                alerts.append(alert)
        return alerts

    _resolve_alert(conn, device_id, "dual_sensor_missing")
    difference = abs(sensor_1 - sensor_2)
    if difference <= DUAL_SENSOR_DIFFERENCE_CLEAR_CM:
        _resolve_alert(conn, device_id, "dual_sensor_disagreement")
    elif difference > DUAL_SENSOR_DIFFERENCE_THRESHOLD_CM and len(samples) >= DUAL_SENSOR_CONSECUTIVE_SAMPLES:
        consecutive_differences = [
            abs(first - second)
            for first, second in samples[:DUAL_SENSOR_CONSECUTIVE_SAMPLES]
            if first is not None
            and second is not None
            and isfinite(first)
            and isfinite(second)
        ]
        if (
            len(consecutive_differences) == DUAL_SENSOR_CONSECUTIVE_SAMPLES
            and all(value > DUAL_SENSOR_DIFFERENCE_THRESHOLD_CM for value in consecutive_differences)
        ):
            alert = _trigger_or_keep_alert(
                conn,
                device_id=device_id,
                rule_key="dual_sensor_disagreement",
                title="Possible Water Surface Waves or Sensor Mismatch",
                message=f"Sensor readings differ by {difference:.1f} cm for {DUAL_SENSOR_CONSECUTIVE_SAMPLES} consecutive samples. Check for water turbulence, then inspect both sensor mounts and echo paths.",
                severity="warning",
                water_percentage=water_percentage,
                distance_cm=distance_cm,
                cooldown_seconds=cooldown_seconds,
                is_muted=is_muted,
            )
            if alert:
                alerts.append(alert)
    return alerts


def evaluate_alerts_for_reading(
    conn: sqlite3.Connection,
    device_id: str,
    evaluated: EvaluatedReading,
    reading_timestamp: str,
    dual_sensor_values: Optional[tuple[Optional[float], Optional[float]]] = None,
    current_reading_id: Optional[int] = None,
    include_current_sensor_sample: bool = True,
) -> list[dict]:
    """Evaluate all threshold, fault, and rapid-loss alerts for an incoming reading."""
    thresholds, is_muted = _load_thresholds(conn)
    new_alerts: list[dict] = []

    # Clear disconnect/stale alerts whenever a packet arrives from the ESP32
    _resolve_alert(conn, device_id, "esp32_disconnected")
    _resolve_alert(conn, device_id, "stale_data")

    if dual_sensor_values is not None:
        new_alerts.extend(
            _evaluate_dual_sensor_alerts(
                conn,
                device_id,
                dual_sensor_values,
                current_reading_id,
                include_current_sensor_sample,
                evaluated.water_percentage,
                evaluated.distance_cm,
                thresholds.cooldown_seconds,
                is_muted,
            )
        )

    # Sensor health rules
    if not evaluated.sensor_valid:
        if evaluated.sensor_status == "calibration_error":
            a = _trigger_or_keep_alert(
                conn,
                device_id=device_id,
                rule_key="calibration_required",
                title="Calibration Required",
                message=evaluated.error_reason or "Tank calibration parameters are invalid.",
                severity="critical",
                water_percentage=None,
                distance_cm=None,
                cooldown_seconds=thresholds.cooldown_seconds,
                is_muted=is_muted,
            )
            if a:
                new_alerts.append(a)
        elif evaluated.sensor_status == "blind_zone_violation":
            a = _trigger_or_keep_alert(
                conn,
                device_id=device_id,
                rule_key="sensor_blind_zone",
                title="Sensor Blind Zone Warning",
                message=evaluated.error_reason or "Water surface is too close to ultrasonic sensor.",
                severity="warning",
                water_percentage=None,
                distance_cm=evaluated.raw_distance_cm,
                cooldown_seconds=thresholds.cooldown_seconds,
                is_muted=is_muted,
            )
            if a:
                new_alerts.append(a)
        elif evaluated.sensor_status in ("sensor_disconnected", "disconnected"):
            a = _trigger_or_keep_alert(
                conn,
                device_id=device_id,
                rule_key="sensor_disconnected",
                title="Ultrasonic Sensor Disconnected",
                message=evaluated.error_reason or "No echo pulses detected from ultrasonic probe.",
                severity="critical",
                water_percentage=None,
                distance_cm=None,
                cooldown_seconds=thresholds.cooldown_seconds,
                is_muted=is_muted,
            )
            if a:
                new_alerts.append(a)
        else:
            a = _trigger_or_keep_alert(
                conn,
                device_id=device_id,
                rule_key="invalid_sensor_reading",
                title="Invalid Ultrasonic Reading",
                message=evaluated.error_reason or f"Sensor reported fault: {evaluated.sensor_status}",
                severity="warning",
                water_percentage=None,
                distance_cm=evaluated.raw_distance_cm,
                cooldown_seconds=thresholds.cooldown_seconds,
                is_muted=is_muted,
            )
            if a:
                new_alerts.append(a)
        return new_alerts

    # Valid sensor reading clears sensor fault rules
    for fault_key in (
        "calibration_required",
        "sensor_blind_zone",
        "sensor_disconnected",
        "invalid_sensor_reading",
    ):
        _resolve_alert(conn, device_id, fault_key)

    pct = float(evaluated.water_percentage or 0.0)
    dist = evaluated.distance_cm
    hyst = thresholds.hysteresis_pct

    # Critical low (< 10%)
    if pct < thresholds.critical_low_pct:
        a = _trigger_or_keep_alert(
            conn,
            device_id=device_id,
            rule_key="water_critical_low",
            title="Critical Low Water Level",
            message=f"Water level dropped to {pct:.1f}% ({evaluated.water_volume_liters:.0f} L remaining).",
            severity="critical",
            water_percentage=pct,
            distance_cm=dist,
            cooldown_seconds=thresholds.cooldown_seconds,
            is_muted=is_muted,
        )
        if a:
            new_alerts.append(a)
    elif pct >= thresholds.critical_low_pct + hyst:
        _resolve_alert(conn, device_id, "water_critical_low")

    # Low (< 25%)
    if pct < thresholds.low_pct:
        a = _trigger_or_keep_alert(
            conn,
            device_id=device_id,
            rule_key="water_low",
            title="Low Water Level",
            message=f"Water level is below {thresholds.low_pct:.0f}% (currently {pct:.1f}%).",
            severity="warning",
            water_percentage=pct,
            distance_cm=dist,
            cooldown_seconds=thresholds.cooldown_seconds,
            is_muted=is_muted,
        )
        if a:
            new_alerts.append(a)
    elif pct >= thresholds.low_pct + hyst:
        _resolve_alert(conn, device_id, "water_low")

    # High (> 90%)
    if pct > thresholds.high_pct:
        a = _trigger_or_keep_alert(
            conn,
            device_id=device_id,
            rule_key="water_high",
            title="High Water Level",
            message=f"Tank is above {thresholds.high_pct:.0f}% (currently {pct:.1f}%).",
            severity="info",
            water_percentage=pct,
            distance_cm=dist,
            cooldown_seconds=thresholds.cooldown_seconds,
            is_muted=is_muted,
        )
        if a:
            new_alerts.append(a)
    elif pct <= thresholds.high_pct - hyst:
        _resolve_alert(conn, device_id, "water_high")

    # Tank Full (>= 98%)
    if pct >= thresholds.full_pct:
        a = _trigger_or_keep_alert(
            conn,
            device_id=device_id,
            rule_key="tank_full",
            title="Tank Full",
            message=f"Water tank has reached full capacity ({pct:.1f}%).",
            severity="warning",
            water_percentage=pct,
            distance_cm=dist,
            cooldown_seconds=thresholds.cooldown_seconds,
            is_muted=is_muted,
        )
        if a:
            new_alerts.append(a)
    elif pct <= thresholds.full_pct - hyst:
        _resolve_alert(conn, device_id, "tank_full")

    # Possible overflow (water surface closer than full calibration distance)
    if evaluated.possible_overflow:
        a = _trigger_or_keep_alert(
            conn,
            device_id=device_id,
            rule_key="possible_overflow",
            title="Possible Tank Overflow",
            message=f"Water surface at {dist:.1f} cm is above the calibrated full mark!",
            severity="critical",
            water_percentage=pct,
            distance_cm=dist,
            cooldown_seconds=thresholds.cooldown_seconds,
            is_muted=is_muted,
        )
        if a:
            new_alerts.append(a)
    else:
        _resolve_alert(conn, device_id, "possible_overflow")

    # Rapid unexpected water loss across recent valid readings (within last 3 minutes)
    recent_valid = conn.execute(
        """
        SELECT timestamp, water_percentage FROM sensor_readings
        WHERE device_id = ? AND sensor_valid = 1 AND water_percentage IS NOT NULL
        ORDER BY id DESC LIMIT 6
        """,
        (device_id,),
    ).fetchall()
    if len(recent_valid) >= 2:
        prev = recent_valid[1]  # row before latest
        dt_min = max(
            1e-6,
            (parse_iso(reading_timestamp) - parse_iso(prev["timestamp"])).total_seconds() / 60.0,
        )
        drop_pct = float(prev["water_percentage"]) - pct
        if dt_min <= 5.0 and drop_pct >= 5.0 and (drop_pct / dt_min) >= thresholds.rapid_loss_pct_per_min:
            rate = drop_pct / dt_min
            a = _trigger_or_keep_alert(
                conn,
                device_id=device_id,
                rule_key="rapid_water_loss",
                title="Unexpected Rapid Water Loss",
                message=f"Water level dropped {drop_pct:.1f}% ({rate:.1f}%/min). Check for leaks or open valves.",
                severity="critical",
                water_percentage=pct,
                distance_cm=dist,
                cooldown_seconds=thresholds.cooldown_seconds,
                is_muted=is_muted,
            )
            if a:
                new_alerts.append(a)
        elif drop_pct <= 0.5:
            _resolve_alert(conn, device_id, "rapid_water_loss")

    return new_alerts


def check_stale_devices(stale_timeout_seconds: int) -> list[dict]:
    """Mark devices stale/disconnected if no telemetry arrived within timeout."""
    triggered: list[dict] = []
    now_dt = datetime.now(timezone.utc)
    now_iso = utc_now_iso()

    with db.connect() as conn:
        thresholds, is_muted = _load_thresholds(conn)
        devices = conn.execute(
            "SELECT device_id, status, last_seen FROM devices WHERE is_active = 1"
        ).fetchall()

        for dev in devices:
            last_seen = dev["last_seen"]
            if not last_seen:
                continue
            elapsed = (now_dt - parse_iso(last_seen)).total_seconds()
            if elapsed > stale_timeout_seconds and dev["status"] == "connected":
                conn.execute(
                    "UPDATE devices SET status = 'disconnected', updated_at = ? WHERE device_id = ?",
                    (now_iso, dev["device_id"]),
                )
                conn.execute(
                    """
                    INSERT INTO connection_history (
                        device_id, connection_type, event, detail, timestamp
                    ) VALUES (?, 'wifi', 'disconnected', ?, ?)
                    """,
                    (
                        dev["device_id"],
                        f"Telemetry timeout after {int(elapsed)}s without readings.",
                        now_iso,
                    ),
                )
                a = _trigger_or_keep_alert(
                    conn,
                    device_id=dev["device_id"],
                    rule_key="esp32_disconnected",
                    title="ESP32 Disconnected / Stale Data",
                    message=f"No telemetry received from {dev['device_id']} for {int(elapsed)} seconds.",
                    severity="critical",
                    water_percentage=None,
                    distance_cm=None,
                    cooldown_seconds=thresholds.cooldown_seconds,
                    is_muted=is_muted,
                )
                if a:
                    triggered.append(a)

    return triggered
