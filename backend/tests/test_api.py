"""End-to-end FastAPI integration tests covering ingestion, auth, calibration, and export."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.database import db
from app.main import app


def _make_client(tmp_path: Path) -> tuple[TestClient, str]:
    db.db_path = tmp_path / "integration.db"
    db.bootstrap_token_path = tmp_path / "bootstrap_token.txt"
    client = TestClient(app)
    client.__enter__()
    # Read generated bootstrap token for AQUASENSE_001
    token_line = db.bootstrap_token_path.read_text(encoding="utf-8").strip()
    token = token_line.split("=", 1)[1]
    return client, token


def test_device_auth_and_end_to_end_lifecycle(tmp_path: Path) -> None:
    client, token = _make_client(tmp_path)
    try:
        # 1. Health check
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        # 2. Unauthorized telemetry ingestion must be rejected (401)
        unauth = client.post(
            "/api/readings",
            json={"device_id": "AQUASENSE_001", "distance_cm": 75.0},
        )
        assert unauth.status_code == 401

        # 3. Valid half-filled reading (75 cm on 25..125 -> 50%, 500 L)
        ok_resp = client.post(
            "/api/readings",
            headers={"X-Device-Token": token},
            json={
                "device_id": "AQUASENSE_001",
                "sensor_type": "AJ-SR04M",
                "distance_cm": 75.0,
                "sensor_valid": True,
                "sensor_status": "healthy",
                "connection_type": "wifi",
                "wifi_rssi": -55,
                "uptime_seconds": 100,
            },
        )
        assert ok_resp.status_code == 201
        data = ok_resp.json()["reading"]
        assert data["sensor_valid"] is True
        assert data["water_percentage"] == 50.0
        assert data["water_volume_liters"] == 500.0

        # 4. Duplicate retry with identical uptime & measurement is deduplicated
        dup_resp = client.post(
            "/api/readings",
            headers={"X-Device-Token": token},
            json={
                "device_id": "AQUASENSE_001",
                "sensor_type": "AJ-SR04M",
                "distance_cm": 75.0,
                "sensor_valid": True,
                "sensor_status": "healthy",
                "connection_type": "wifi",
                "wifi_rssi": -55,
                "uptime_seconds": 100,
            },
        )
        assert dup_resp.status_code == 201
        assert dup_resp.json()["deduplicated"] is True

        # 5. Send invalid out-of-range reading (604 cm) -> latest reflects fault, last_valid freezes at 50%
        bad_resp = client.post(
            "/api/readings",
            headers={"X-Device-Token": token},
            json={
                "device_id": "AQUASENSE_001",
                "sensor_type": "AJ-SR04M",
                "distance_cm": 604.0,
                "sensor_valid": True,
                "sensor_status": "healthy",
                "connection_type": "wifi",
                "uptime_seconds": 104,
            },
        )
        assert bad_resp.status_code == 201
        bad_reading = bad_resp.json()["reading"]
        assert bad_reading["sensor_valid"] is False
        assert bad_reading["sensor_status"] == "out_of_range"
        assert bad_reading["water_percentage"] is None

        latest_state = client.get("/api/readings/latest/AQUASENSE_001").json()
        assert latest_state["latest"]["sensor_valid"] is False
        assert latest_state["last_valid"]["sensor_valid"] is True
        assert latest_state["last_valid"]["water_percentage"] == 50.0

        # 6. Disconnect device and confirm device_status updates cleanly
        disc = client.post("/api/devices/AQUASENSE_001/disconnect")
        assert disc.status_code == 200
        latest_after_disc = client.get("/api/readings/latest/AQUASENSE_001").json()
        assert latest_after_disc["device_status"] == "disconnected"
        assert latest_after_disc["last_valid"]["is_stale"] is True

        # 7. Calibrate empty point using manual override, then reset
        cal_res = client.post(
            "/api/tank/AQUASENSE_001/calibrate",
            json={"device_id": "AQUASENSE_001", "action": "set_empty", "distance_cm": 130.0},
        )
        assert cal_res.status_code == 200
        assert cal_res.json()["empty_distance_cm"] == 130.0

        cal_reset = client.post(
            "/api/tank/AQUASENSE_001/calibrate",
            json={"device_id": "AQUASENSE_001", "action": "reset"},
        )
        assert cal_reset.status_code == 200
        assert cal_reset.json()["empty_distance_cm"] == 125.0

        # 8. Export CSV & clear history with confirm=true
        csv_resp = client.get("/api/readings/export/csv/AQUASENSE_001?range=all")
        assert csv_resp.status_code == 200
        assert "water_percentage" in csv_resp.text

        clear_fail = client.delete("/api/readings/history/AQUASENSE_001")
        assert clear_fail.status_code == 400
        clear_ok = client.delete("/api/readings/history/AQUASENSE_001?confirm=true")
        assert clear_ok.status_code == 200
        assert clear_ok.json()["deleted_rows"] >= 2
    finally:
        client.__exit__(None, None, None)


def test_websocket_device_and_dashboard_broadcast(tmp_path: Path) -> None:
    client, token = _make_client(tmp_path)
    try:
        with client.websocket_connect("/ws/live") as dash_ws:
            snapshot = dash_ws.receive_json()
            assert snapshot["type"] == "snapshot"

            with client.websocket_connect(f"/ws/device/AQUASENSE_001?token={token}") as dev_ws:
                sync = dev_ws.receive_json()
                assert sync["type"] == "config_sync"

                dev_ws.send_json(
                    {
                        "device_id": "AQUASENSE_001",
                        "sensor_type": "AJ-SR04M",
                        "distance_cm": 35.0,
                        "sensor_valid": True,
                        "sensor_status": "healthy",
                        "connection_type": "wifi",
                        "wifi_rssi": -52,
                        "uptime_seconds": 250,
                    }
                )
                ack = dev_ws.receive_json()
                assert ack["type"] == "ack"
                assert ack["water_percentage"] == 90.0

                event = dash_ws.receive_json()
                assert event["type"] == "reading"
                assert event["payload"]["water_percentage"] == 90.0
                assert event["payload"]["water_volume_liters"] == 900.0
    finally:
        client.__exit__(None, None, None)


def test_persistence_across_restart_and_analytics(tmp_path: Path) -> None:
    client1, token = _make_client(tmp_path)
    try:
        # Update tank config & preferences, ingest readings
        r_cfg = client1.put(
            "/api/tank/AQUASENSE_001",
            json={
                "device_id": "AQUASENSE_001",
                "tank_name": "Basement Sump",
                "tank_shape": "rectangular",
                "sensor_type": "AJ-SR04M",
                "tank_height_cm": 100.0,
                "tank_width_cm": 100.0,
                "tank_length_cm": 200.0,
                "tank_diameter_cm": 112.84,
                "total_capacity_liters": 2000.0,
                "sensor_offset_cm": 25.0,
                "min_measurable_cm": 20.0,
                "max_measurable_cm": 160.0,
                "blind_zone_cm": 20.0,
                "sampling_interval_ms": 2000,
                "median_window": 1,
                "ema_enabled": False,
                "ema_alpha": 0.35,
            },
        )
        assert r_cfg.status_code == 200
        client1.put("/api/preferences", json={"theme": "dark", "wizard_completed": True})

        for idx, dist in enumerate([50.0, 60.0, 75.0], start=1):
            resp = client1.post(
                "/api/readings",
                headers={"X-Device-Token": token},
                json={
                    "device_id": "AQUASENSE_001",
                    "distance_cm": dist,
                    "sensor_valid": True,
                    "connection_type": "wifi",
                    "uptime_seconds": idx * 10,
                },
            )
            assert resp.status_code == 201
    finally:
        client1.__exit__(None, None, None)

    # Restart FastAPI application pointing to the exact same SQLite DB
    client2 = TestClient(app)
    client2.__enter__()
    try:
        tank = client2.get("/api/tank/AQUASENSE_001").json()
        assert tank["tank_name"] == "Basement Sump"
        assert tank["total_capacity_liters"] == 2000.0

        prefs = client2.get("/api/preferences").json()
        assert prefs["theme"] == "dark"
        assert prefs["wizard_completed"] is True

        analytics = client2.get("/api/readings/analytics/AQUASENSE_001?range=24h").json()
        assert analytics["valid_samples"] == 3
        assert analytics["estimated_consumption_liters"] > 0
    finally:
        client2.__exit__(None, None, None)



def test_dual_and_ph(tmp_path: Path) -> None:
    client, _ = _make_client(tmp_path)
    try:
        for a, b, expected in [(65, 85, 75), (None, 75, 75), (75, 12, 75), (None, None, None)]:
            response = client.post("/api/readings/serial-bridge", json={
                "connection_type": "serial", "distance_1_cm": a, "distance_2_cm": b, "ph": 6.3,
            })
            assert response.status_code == 200
            row = client.get("/api/readings/latest/AQUASENSE_001").json()["latest"]
            assert row["distance_1_cm"] == a and row["distance_2_cm"] == b
            assert row["ph"] == 6.3 and row["raw_distance_cm"] == expected
            assert row["water_percentage"] == (50 if expected else None)
    finally:
        client.__exit__(None, None, None)


def test_dual_sensor_disagreement_alert_hysteresis(tmp_path: Path) -> None:
    client, _ = _make_client(tmp_path)
    try:
        for _ in range(3):
            boundary = client.post("/api/readings/serial-bridge", json={
                "connection_type": "serial", "distance_1_cm": 40, "distance_2_cm": 55,
            })
            assert boundary.status_code == 200
            assert boundary.json()["alerts_triggered"] == 0

        for expected_alerts in (0, 0, 1):
            response = client.post("/api/readings/serial-bridge", json={
                "connection_type": "serial", "distance_1_cm": 40, "distance_2_cm": 56,
            })
            assert response.status_code == 200
            assert response.json()["alerts_triggered"] == expected_alerts

        active = client.get("/api/alerts/AQUASENSE_001?active_only=true").json()
        assert any(alert["rule_key"] == "dual_sensor_disagreement" for alert in active)

        recovered = client.post("/api/readings/serial-bridge", json={
            "connection_type": "serial", "distance_1_cm": 40, "distance_2_cm": 51,
        })
        assert recovered.status_code == 200
        active_after_recovery = client.get("/api/alerts/AQUASENSE_001?active_only=true").json()
        assert all(alert["rule_key"] != "dual_sensor_disagreement" for alert in active_after_recovery)

        for expected_alerts in (0, 0, 1):
            response = client.post("/api/readings/serial-bridge", json={
                "connection_type": "serial", "distance_1_cm": 40, "distance_2_cm": None,
            })
            assert response.status_code == 200
            assert response.json()["alerts_triggered"] == expected_alerts

        active_missing = client.get("/api/alerts/AQUASENSE_001?active_only=true").json()
        assert any(alert["rule_key"] == "dual_sensor_missing" for alert in active_missing)
    finally:
        client.__exit__(None, None, None)


def test_usb_recovers_from_timeout(tmp_path: Path) -> None:
    client, _ = _make_client(tmp_path)
    try:
        for cm, pct in [(None, None), (75, 50)]:
            response = client.post("/api/readings/serial-bridge", json={
                "connection_type": "serial", "distance_cm": cm, "sensor_valid": cm is not None,
            })
            assert response.status_code == 200
            assert response.json()["reading"]["water_percentage"] == pct
    finally:
        client.__exit__(None, None, None)
