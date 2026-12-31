"""User preferences, alert thresholds, setup wizard state, and retention cleanup."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends

from ..database import db, utc_now_iso
from ..models import AlertThresholds, UserPreferencesOut, UserPreferencesUpdate
from ..services import verify_admin_header

router = APIRouter(
    prefix="/api/preferences", tags=["preferences"], dependencies=[Depends(verify_admin_header)]
)


def _row_to_prefs_out(row) -> UserPreferencesOut:
    thresholds = AlertThresholds(**json.loads(row["alert_thresholds_json"]))
    return UserPreferencesOut(
        theme=row["theme"],
        reduced_motion=bool(row["reduced_motion"]),
        sound_enabled=bool(row["sound_enabled"]),
        browser_notifications=bool(row["browser_notifications"]),
        muted_until=row["muted_until"],
        show_blind_zone=bool(row["show_blind_zone"]),
        unit_system=row["unit_system"],
        wizard_completed=bool(row["wizard_completed"]),
        retention_days=int(row["retention_days"]),
        preferred_connection_mode=row["preferred_connection_mode"],
        alert_thresholds=thresholds,
        updated_at=row["updated_at"],
    )


@router.get("", response_model=UserPreferencesOut)
def get_preferences() -> UserPreferencesOut:
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM user_preferences WHERE id = 1").fetchone()
    return _row_to_prefs_out(row)


@router.put("", response_model=UserPreferencesOut)
def update_preferences(payload: UserPreferencesUpdate) -> UserPreferencesOut:
    now = utc_now_iso()
    with db.connect() as conn:
        current = conn.execute("SELECT * FROM user_preferences WHERE id = 1").fetchone()
        thresholds_json = (
            json.dumps(payload.alert_thresholds.model_dump())
            if payload.alert_thresholds is not None
            else current["alert_thresholds_json"]
        )
        muted_until = (
            payload.muted_until
            if "muted_until" in payload.model_fields_set
            else current["muted_until"]
        )
        conn.execute(
            """
            UPDATE user_preferences
            SET theme = COALESCE(?, theme),
                reduced_motion = COALESCE(?, reduced_motion),
                sound_enabled = COALESCE(?, sound_enabled),
                browser_notifications = COALESCE(?, browser_notifications),
                muted_until = ?,
                show_blind_zone = COALESCE(?, show_blind_zone),
                unit_system = COALESCE(?, unit_system),
                wizard_completed = COALESCE(?, wizard_completed),
                retention_days = COALESCE(?, retention_days),
                preferred_connection_mode = COALESCE(?, preferred_connection_mode),
                alert_thresholds_json = ?,
                updated_at = ?
            WHERE id = 1
            """,
            (
                payload.theme,
                int(payload.reduced_motion) if payload.reduced_motion is not None else None,
                int(payload.sound_enabled) if payload.sound_enabled is not None else None,
                int(payload.browser_notifications)
                if payload.browser_notifications is not None
                else None,
                muted_until,
                int(payload.show_blind_zone) if payload.show_blind_zone is not None else None,
                payload.unit_system,
                int(payload.wizard_completed) if payload.wizard_completed is not None else None,
                payload.retention_days,
                payload.preferred_connection_mode,
                thresholds_json,
                now,
            ),
        )
        updated = conn.execute("SELECT * FROM user_preferences WHERE id = 1").fetchone()
    return _row_to_prefs_out(updated)


@router.post("/retention/cleanup")
def run_retention_cleanup() -> dict:
    with db.connect() as conn:
        prefs = conn.execute("SELECT retention_days FROM user_preferences WHERE id = 1").fetchone()
        days = int(prefs["retention_days"]) if prefs else 90
        cutoff = (
            (datetime.now(timezone.utc) - timedelta(days=days))
            .isoformat(timespec="seconds")
            .replace("+00:00", "Z")
        )
        cur = conn.execute("DELETE FROM sensor_readings WHERE timestamp < ?", (cutoff,))
    return {"deleted_readings": cur.rowcount, "retention_days": days, "cutoff": cutoff}
