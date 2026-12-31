"""Alert history, acknowledgements, notifications, and test alert endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query

from ..database import db, utc_now_iso
from ..models import AlertOut, NotificationOut
from ..services import verify_admin_header
from ..ws_manager import ws_manager

router = APIRouter(prefix="/api/alerts", tags=["alerts"], dependencies=[Depends(verify_admin_header)])


def _row_to_alert(row) -> AlertOut:
    return AlertOut(
        id=int(row["id"]),
        device_id=row["device_id"],
        rule_key=row["rule_key"],
        title=row["title"],
        message=row["message"],
        severity=row["severity"],
        water_percentage=row["water_percentage"],
        distance_cm=row["distance_cm"],
        acknowledged=bool(row["acknowledged"]),
        acknowledged_at=row["acknowledged_at"],
        triggered_at=row["triggered_at"],
        resolved_at=row["resolved_at"],
    )


@router.get("/{device_id}", response_model=list[AlertOut])
def list_alerts(
    device_id: str,
    active_only: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[AlertOut]:
    with db.connect() as conn:
        if active_only:
            rows = conn.execute(
                """
                SELECT * FROM alert_history
                WHERE device_id = ? AND resolved_at IS NULL
                ORDER BY id DESC LIMIT ?
                """,
                (device_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM alert_history
                WHERE device_id = ?
                ORDER BY id DESC LIMIT ?
                """,
                (device_id, limit),
            ).fetchall()
    return [_row_to_alert(r) for r in rows]


@router.post("/{alert_id}/acknowledge", response_model=AlertOut)
def acknowledge_alert(alert_id: int) -> AlertOut:
    now = utc_now_iso()
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM alert_history WHERE id = ?", (alert_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Alert not found.")
        conn.execute(
            "UPDATE alert_history SET acknowledged = 1, acknowledged_at = ? WHERE id = ?",
            (now, alert_id),
        )
        updated = conn.execute("SELECT * FROM alert_history WHERE id = ?", (alert_id,)).fetchone()
    return _row_to_alert(updated)


@router.post("/acknowledge-all/{device_id}")
def acknowledge_all_alerts(device_id: str) -> dict:
    now = utc_now_iso()
    with db.connect() as conn:
        cur = conn.execute(
            """
            UPDATE alert_history
            SET acknowledged = 1, acknowledged_at = ?
            WHERE device_id = ? AND acknowledged = 0
            """,
            (now, device_id),
        )
    return {"acknowledged_count": cur.rowcount}


@router.get("/notifications/list", response_model=list[NotificationOut])
def list_notifications(limit: int = Query(default=50, ge=1, le=200)) -> list[NotificationOut]:
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT * FROM notifications ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
    return [
        NotificationOut(
            id=int(r["id"]),
            device_id=r["device_id"],
            alert_id=r["alert_id"],
            title=r["title"],
            message=r["message"],
            severity=r["severity"],
            category=r["category"],
            is_read=bool(r["is_read"]),
            created_at=r["created_at"],
        )
        for r in rows
    ]


@router.post("/notifications/{notification_id}/read")
def mark_notification_read(notification_id: int) -> dict:
    with db.connect() as conn:
        conn.execute("UPDATE notifications SET is_read = 1 WHERE id = ?", (notification_id,))
    return {"ok": True}


@router.post("/notifications/read-all")
def mark_all_notifications_read() -> dict:
    with db.connect() as conn:
        conn.execute("UPDATE notifications SET is_read = 1 WHERE is_read = 0")
    return {"ok": True}


@router.post("/test/{device_id}")
async def trigger_test_notification(device_id: str) -> dict:
    """Create a clearly tagged test notification without modifying sensor history."""
    now = utc_now_iso()
    with db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO notifications (
                device_id, alert_id, title, message, severity, category, is_read, created_at
            ) VALUES (?, NULL, ?, ?, 'info', 'test', 0, ?)
            """,
            (
                device_id,
                "Test Alert Notification",
                "AquaSense notification pipeline verified (sound, badge, and browser alerts).",
                now,
            ),
        )
        notif_id = int(cur.lastrowid)

    payload = {
        "id": notif_id,
        "device_id": device_id,
        "title": "Test Alert Notification",
        "message": "AquaSense notification pipeline verified (sound, badge, and browser alerts).",
        "severity": "info",
        "category": "test",
        "created_at": now,
    }
    await ws_manager.broadcast("notification", payload)
    return payload
