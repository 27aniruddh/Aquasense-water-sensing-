"""Tests for smart alert hysteresis, cooldown, rapid loss, and disconnected ESP32 detection."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.alerts import check_stale_devices, evaluate_alerts_for_reading
from app.calculator import EvaluatedReading
from app.database import DatabaseManager, db


def _setup_temp_db(tmp_path: Path) -> DatabaseManager:
    db_file = tmp_path / "test_alerts.db"
    db.db_path = db_file
    db.bootstrap_token_path = tmp_path / "bootstrap.txt"
    db.init_db()
    return db


def _make_valid_eval(pct: float, dist: float, overflow: bool = False) -> EvaluatedReading:
    vol = round(pct * 10.0, 2)
    return EvaluatedReading(
        sensor_valid=True,
        sensor_status="healthy",
        error_reason=None,
        raw_distance_cm=dist,
        distance_cm=dist,
        ema_distance_cm=dist,
        water_height_cm=round(125.0 - dist, 2),
        water_percentage=pct,
        water_volume_liters=vol,
        remaining_capacity_liters=round(1000.0 - vol, 2),
        status_label="Normal",
        status_color="blue",
        blind_zone_warning=False,
        possible_overflow=overflow,
    )


def test_low_alert_hysteresis_and_no_spam(tmp_path: Path) -> None:
    mgr = _setup_temp_db(tmp_path)
    ts = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")

    with mgr.connect() as conn:
        # 1. Drop to 8% -> triggers BOTH water_critical_low and water_low
        alerts1 = evaluate_alerts_for_reading(conn, "AQUASENSE_001", _make_valid_eval(8.0, 117.0), ts)
        keys1 = {a["rule_key"] for a in alerts1}
        assert "water_critical_low" in keys1
        assert "water_low" in keys1

        # 2. Still at 9% -> already active, must NOT re-trigger duplicate alerts
        alerts2 = evaluate_alerts_for_reading(conn, "AQUASENSE_001", _make_valid_eval(9.0, 116.0), ts)
        assert alerts2 == []

        # 3. Rise to 11% (below 10 + 3 hysteresis) -> critical_low stays active
        evaluate_alerts_for_reading(conn, "AQUASENSE_001", _make_valid_eval(11.0, 114.0), ts)
        active = conn.execute(
            "SELECT rule_key FROM alert_history WHERE resolved_at IS NULL"
        ).fetchall()
        assert "water_critical_low" in {r["rule_key"] for r in active}

        # 4. Rise to 30% -> both critical_low and low resolve via hysteresis
        evaluate_alerts_for_reading(conn, "AQUASENSE_001", _make_valid_eval(30.0, 95.0), ts)
        active_after = conn.execute(
            "SELECT rule_key FROM alert_history WHERE resolved_at IS NULL"
        ).fetchall()
        assert len(active_after) == 0


def test_disconnected_esp32_watchdog(tmp_path: Path) -> None:
    mgr = _setup_temp_db(tmp_path)
    stale_time = (
        (datetime.now(timezone.utc) - timedelta(seconds=90))
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z")
    )
    with mgr.connect() as conn:
        conn.execute(
            "UPDATE devices SET status = 'connected', last_seen = ? WHERE device_id = 'AQUASENSE_001'",
            (stale_time,),
        )

    triggered = check_stale_devices(stale_timeout_seconds=30)
    assert len(triggered) == 1
    assert triggered[0]["rule_key"] == "esp32_disconnected"

    with mgr.connect() as conn:
        dev = conn.execute(
            "SELECT status FROM devices WHERE device_id = 'AQUASENSE_001'"
        ).fetchone()
        assert dev["status"] == "disconnected"
