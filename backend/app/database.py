"""SQLite database initialization, schema management, and thread-safe access."""

from __future__ import annotations

import hashlib
import os
import json
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from .config import settings
from .models import AlertThresholds, SENSOR_PROFILES, SensorType


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format with millisecond precision."""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def hash_token(token: str) -> str:
    """Compute SHA-256 hex digest of a device or admin auth token."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def generate_device_token() -> tuple[str, str, str]:
    """Generate a random device token along with its SHA-256 hash and last-4 hint."""
    raw = f"aq_{secrets.token_hex(16)}"
    return raw, hash_token(raw), raw[-4:]


class DatabaseManager:
    """Manages SQLite connections, automatic migrations, and default seed data."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or settings.db_path
        self.bootstrap_token_path = self.db_path.parent / "bootstrap_device_token.txt"

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=10.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=5000;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_db(self) -> None:
        """Create all required tables, indexes, and default records if absent."""
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS devices (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL UNIQUE,
                    name TEXT NOT NULL,
                    token_hash TEXT NOT NULL,
                    token_hint TEXT NOT NULL,
                    sensor_type TEXT NOT NULL DEFAULT 'AJ-SR04M',
                    ip_address TEXT,
                    mdns_host TEXT DEFAULT 'aquasense.local',
                    ble_name TEXT DEFAULT 'AquaSense-ESP32',
                    connection_type TEXT NOT NULL DEFAULT 'wifi',
                    polling_interval_ms INTEGER NOT NULL DEFAULT 2000,
                    is_active INTEGER NOT NULL DEFAULT 1,
                    status TEXT NOT NULL DEFAULT 'disconnected',
                    last_seen TEXT,
                    last_rssi INTEGER,
                    uptime_seconds INTEGER,
                    latency_ms REAL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sensor_readings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL,
                    timestamp TEXT NOT NULL,
                    sensor_type TEXT NOT NULL,
                    raw_distance_cm REAL,
                    distance_cm REAL,
                    ema_distance_cm REAL,
                    water_height_cm REAL,
                    water_percentage REAL,
                    water_volume_liters REAL,
                    remaining_capacity_liters REAL,
                    sensor_valid INTEGER NOT NULL,
                    sensor_status TEXT NOT NULL,
                    error_reason TEXT,
                    connection_type TEXT NOT NULL,
                    wifi_rssi INTEGER,
                    uptime_seconds INTEGER,
                    is_stale INTEGER NOT NULL DEFAULT 0,
                    dedup_hash TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_readings_device_time
                    ON sensor_readings(device_id, timestamp DESC);
                CREATE INDEX IF NOT EXISTS idx_readings_valid_time
                    ON sensor_readings(sensor_valid, timestamp DESC);
                CREATE INDEX IF NOT EXISTS idx_readings_dedup
                    ON sensor_readings(device_id, dedup_hash);

                CREATE TABLE IF NOT EXISTS tank_configuration (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL UNIQUE,
                    tank_name TEXT NOT NULL DEFAULT 'Main Overhead Tank',
                    tank_shape TEXT NOT NULL DEFAULT 'cylindrical',
                    sensor_type TEXT NOT NULL DEFAULT 'AJ-SR04M',
                    tank_height_cm REAL NOT NULL DEFAULT 100.0,
                    tank_width_cm REAL NOT NULL DEFAULT 100.0,
                    tank_length_cm REAL NOT NULL DEFAULT 100.0,
                    tank_diameter_cm REAL NOT NULL DEFAULT 112.84,
                    total_capacity_liters REAL NOT NULL DEFAULT 1000.0,
                    sensor_offset_cm REAL NOT NULL DEFAULT 25.0,
                    min_measurable_cm REAL NOT NULL DEFAULT 20.0,
                    max_measurable_cm REAL NOT NULL DEFAULT 150.0,
                    blind_zone_cm REAL NOT NULL DEFAULT 20.0,
                    sampling_interval_ms INTEGER NOT NULL DEFAULT 2000,
                    median_window INTEGER NOT NULL DEFAULT 5,
                    ema_enabled INTEGER NOT NULL DEFAULT 1,
                    ema_alpha REAL NOT NULL DEFAULT 0.35,
                    custom_table_json TEXT NOT NULL DEFAULT '[]',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS calibration_settings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL UNIQUE,
                    empty_distance_cm REAL NOT NULL DEFAULT 125.0,
                    full_distance_cm REAL NOT NULL DEFAULT 25.0,
                    last_calibrated_at TEXT,
                    calibration_valid INTEGER NOT NULL DEFAULT 1,
                    calibration_note TEXT NOT NULL DEFAULT 'Default factory geometry (100 cm tank + 25 cm offset)',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS alert_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL,
                    rule_key TEXT NOT NULL,
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    water_percentage REAL,
                    distance_cm REAL,
                    acknowledged INTEGER NOT NULL DEFAULT 0,
                    acknowledged_at TEXT,
                    triggered_at TEXT NOT NULL,
                    resolved_at TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_alerts_device_time
                    ON alert_history(device_id, triggered_at DESC);
                CREATE INDEX IF NOT EXISTS idx_alerts_active
                    ON alert_history(device_id, rule_key, resolved_at);

                CREATE TABLE IF NOT EXISTS notifications (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL,
                    alert_id INTEGER,
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'alert',
                    is_read INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(alert_id) REFERENCES alert_history(id) ON DELETE SET NULL
                );

                CREATE INDEX IF NOT EXISTS idx_notifications_time
                    ON notifications(created_at DESC);

                CREATE TABLE IF NOT EXISTS connection_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL,
                    connection_type TEXT NOT NULL,
                    event TEXT NOT NULL,
                    detail TEXT,
                    ip_address TEXT,
                    latency_ms REAL,
                    wifi_rssi INTEGER,
                    timestamp TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_conn_history_time
                    ON connection_history(device_id, timestamp DESC);

                CREATE TABLE IF NOT EXISTS user_preferences (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    theme TEXT NOT NULL DEFAULT 'system',
                    reduced_motion INTEGER NOT NULL DEFAULT 0,
                    sound_enabled INTEGER NOT NULL DEFAULT 1,
                    browser_notifications INTEGER NOT NULL DEFAULT 0,
                    muted_until TEXT,
                    show_blind_zone INTEGER NOT NULL DEFAULT 1,
                    unit_system TEXT NOT NULL DEFAULT 'metric',
                    wizard_completed INTEGER NOT NULL DEFAULT 0,
                    retention_days INTEGER NOT NULL DEFAULT 90,
                    preferred_connection_mode TEXT NOT NULL DEFAULT 'wifi',
                    alert_thresholds_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )
            columns = {row[1] for row in conn.execute("PRAGMA table_info(sensor_readings)")}
            for name in ("distance_1_cm", "distance_2_cm", "ph", "ph_mv"):
                if name not in columns:
                    conn.execute(f"ALTER TABLE sensor_readings ADD COLUMN {name} REAL")
            self._seed_defaults(conn)

    def _seed_defaults(self, conn: sqlite3.Connection) -> None:
        now = utc_now_iso()

        # Default device AQUASENSE_001
        existing_device = conn.execute(
            "SELECT id FROM devices WHERE device_id = ?", ("AQUASENSE_001",)
        ).fetchone()
        if not existing_device:
            raw_token, token_hash, hint = generate_device_token()
            if os.getenv("RENDER"):
                raw_token = os.environ["AQUASENSE_DEVICE_TOKEN"]
                if len(raw_token) < 16:
                    raise RuntimeError("Set a longer AQUASENSE_DEVICE_TOKEN")
                token_hash, hint = hash_token(raw_token), raw_token[-4:]
            conn.execute(
                """
                INSERT INTO devices (
                    device_id, name, token_hash, token_hint, sensor_type,
                    mdns_host, ble_name, connection_type, polling_interval_ms,
                    is_active, status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'disconnected', ?, ?)
                """,
                (
                    "AQUASENSE_001",
                    "Main Tank ESP32",
                    token_hash,
                    hint,
                    SensorType.AJ_SR04M.value,
                    "aquasense.local",
                    "AquaSense-ESP32",
                    "wifi",
                    2000,
                    now,
                    now,
                ),
            )
            # Save initial bootstrap token once locally (gitignored) so CLI/firmware scripts can inspect it.
            self.bootstrap_token_path.parent.mkdir(parents=True, exist_ok=True)
            self.bootstrap_token_path.write_text(
                f"AQUASENSE_001={raw_token}\n", encoding="utf-8"
            )

        # Default tank configuration (Section 6 defaults)
        if not conn.execute(
            "SELECT id FROM tank_configuration WHERE device_id = ?", ("AQUASENSE_001",)
        ).fetchone():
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
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "AQUASENSE_001",
                    "Main Overhead Tank",
                    "cylindrical",
                    SensorType.AJ_SR04M.value,
                    100.0,
                    100.0,
                    100.0,
                    112.84,
                    1000.0,
                    25.0,
                    float(profile["rated_min_cm"]),
                    150.0,
                    float(profile["default_blind_zone_cm"]),
                    2000,
                    5,
                    1,
                    0.35,
                    "[]",
                    now,
                ),
            )

        # Default calibration settings (Empty=125 cm, Full=25 cm)
        if not conn.execute(
            "SELECT id FROM calibration_settings WHERE device_id = ?", ("AQUASENSE_001",)
        ).fetchone():
            conn.execute(
                """
                INSERT INTO calibration_settings (
                    device_id, empty_distance_cm, full_distance_cm,
                    last_calibrated_at, calibration_valid, calibration_note, updated_at
                ) VALUES (?, 125.0, 25.0, ?, 1, ?, ?)
                """,
                (
                    "AQUASENSE_001",
                    now,
                    "Default configuration: 100 cm tank height + 25 cm sensor mounting offset",
                    now,
                ),
            )

        # Default user preferences
        if not conn.execute("SELECT id FROM user_preferences WHERE id = 1").fetchone():
            conn.execute(
                """
                INSERT INTO user_preferences (
                    id, theme, reduced_motion, sound_enabled, browser_notifications,
                    muted_until, show_blind_zone, unit_system, wizard_completed,
                    retention_days, preferred_connection_mode, alert_thresholds_json, updated_at
                ) VALUES (1, 'system', 0, 1, 0, NULL, 1, 'metric', 0, ?, 'wifi', ?, ?)
                """,
                (
                    settings.retention_days,
                    json.dumps(AlertThresholds().model_dump()),
                    now,
                ),
            )


db = DatabaseManager()
