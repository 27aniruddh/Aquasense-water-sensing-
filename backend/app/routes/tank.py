"""Tank geometry, sensor profiles, and calibration endpoints."""

from __future__ import annotations

import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

from ..calculator import calculate_geometric_capacity_liters
from ..database import db, utc_now_iso
from ..models import (
    CalibrationActionRequest,
    SENSOR_PROFILES,
    SensorType,
    TankConfigOut,
    TankConfigUpdate,
)
from ..services import (
    build_esp32_sync_payload,
    get_or_create_tank_and_cal,
    row_to_tank_config_out,
    verify_admin_header,
)
from ..ws_manager import ws_manager

router = APIRouter(prefix="/api/tank", tags=["tank"], dependencies=[Depends(verify_admin_header)])


@router.get("/profiles")
def get_sensor_profiles() -> dict:
    return SENSOR_PROFILES


@router.get("/{device_id}", response_model=TankConfigOut)
def get_tank_config(device_id: str) -> TankConfigOut:
    with db.connect() as conn:
        tank, cal = get_or_create_tank_and_cal(conn, device_id)
        return row_to_tank_config_out(tank, cal)


@router.put("/{device_id}", response_model=TankConfigOut)
async def update_tank_config(device_id: str, payload: TankConfigUpdate) -> TankConfigOut:
    now = utc_now_iso()
    profile = SENSOR_PROFILES[payload.sensor_type.value]
    rated_min = float(profile["rated_min_cm"])
    rated_max = float(profile["rated_max_cm"])

    if payload.max_measurable_cm <= payload.min_measurable_cm:
        raise HTTPException(
            status_code=400,
            detail="Maximum measurable distance must be greater than minimum measurable distance.",
        )
    if payload.max_measurable_cm > rated_max:
        raise HTTPException(
            status_code=400,
            detail=f"{payload.sensor_type.value} maximum rated distance is {rated_max:.0f} cm.",
        )
    if payload.min_measurable_cm < rated_min:
        raise HTTPException(
            status_code=400,
            detail=f"{payload.sensor_type.value} minimum rated distance is {rated_min:.0f} cm.",
        )

    empty_dist = (
        payload.empty_distance_cm
        if payload.empty_distance_cm is not None
        else round(payload.tank_height_cm + payload.sensor_offset_cm, 2)
    )
    full_dist = (
        payload.full_distance_cm
        if payload.full_distance_cm is not None
        else round(payload.sensor_offset_cm, 2)
    )

    if empty_dist <= full_dist:
        raise HTTPException(
            status_code=400,
            detail="Empty tank distance must be strictly greater than full tank distance.",
        )

    capacity = payload.total_capacity_liters
    if payload.tank_shape.value == "custom":
        if len(payload.custom_table) < 2:
            raise HTTPException(
                status_code=400,
                detail="Custom tank shape requires at least 2 calibration table entries.",
            )
        max_table_vol = max(pt.volume_liters for pt in payload.custom_table)
        if max_table_vol > 0:
            capacity = max_table_vol

    with db.connect() as conn:
        get_or_create_tank_and_cal(conn, device_id)
        conn.execute(
            """
            UPDATE tank_configuration
            SET tank_name = ?,
                tank_shape = ?,
                sensor_type = ?,
                tank_height_cm = ?,
                tank_width_cm = ?,
                tank_length_cm = ?,
                tank_diameter_cm = ?,
                total_capacity_liters = ?,
                sensor_offset_cm = ?,
                min_measurable_cm = ?,
                max_measurable_cm = ?,
                blind_zone_cm = ?,
                sampling_interval_ms = ?,
                median_window = ?,
                ema_enabled = ?,
                ema_alpha = ?,
                custom_table_json = ?,
                updated_at = ?
            WHERE device_id = ?
            """,
            (
                payload.tank_name,
                payload.tank_shape.value,
                payload.sensor_type.value,
                payload.tank_height_cm,
                payload.tank_width_cm,
                payload.tank_length_cm,
                payload.tank_diameter_cm,
                capacity,
                payload.sensor_offset_cm,
                payload.min_measurable_cm,
                payload.max_measurable_cm,
                payload.blind_zone_cm,
                payload.sampling_interval_ms,
                payload.median_window,
                1 if payload.ema_enabled else 0,
                payload.ema_alpha,
                json.dumps([pt.model_dump() for pt in payload.custom_table]),
                now,
                device_id,
            ),
        )
        conn.execute(
            """
            UPDATE calibration_settings
            SET empty_distance_cm = ?,
                full_distance_cm = ?,
                calibration_valid = 1,
                calibration_note = ?,
                updated_at = ?
            WHERE device_id = ?
            """,
            (
                empty_dist,
                full_dist,
                f"Configured for {payload.tank_shape.value} tank ({capacity:.0f} L)",
                now,
                device_id,
            ),
        )
        conn.execute(
            "UPDATE devices SET sensor_type = ?, polling_interval_ms = ?, updated_at = ? WHERE device_id = ?",
            (payload.sensor_type.value, payload.sampling_interval_ms, now, device_id),
        )
        tank, cal = get_or_create_tank_and_cal(conn, device_id)
        out = row_to_tank_config_out(tank, cal)
        sync_payload = build_esp32_sync_payload(tank, cal)

    await ws_manager.send_to_device(device_id, sync_payload)
    await ws_manager.broadcast("tank_config", out.model_dump())
    return out


@router.post("/{device_id}/calibrate", response_model=TankConfigOut)
async def calibrate_tank(device_id: str, req: CalibrationActionRequest) -> TankConfigOut:
    now = utc_now_iso()
    with db.connect() as conn:
        tank, cal = get_or_create_tank_and_cal(conn, device_id)

        if req.action == "reset":
            default_empty = round(float(tank["tank_height_cm"]) + float(tank["sensor_offset_cm"]), 2)
            default_full = round(float(tank["sensor_offset_cm"]), 2)
            if default_empty <= default_full:
                default_empty = 125.0
                default_full = 25.0
            conn.execute(
                """
                UPDATE calibration_settings
                SET empty_distance_cm = ?,
                    full_distance_cm = ?,
                    last_calibrated_at = ?,
                    calibration_valid = 1,
                    calibration_note = 'Reset to geometric defaults (tank height + sensor offset)',
                    updated_at = ?
                WHERE device_id = ?
                """,
                (default_empty, default_full, now, now, device_id),
            )
        else:
            measured_distance: Optional[float] = req.distance_cm
            if measured_distance is None:
                latest = conn.execute(
                    """
                    SELECT raw_distance_cm, distance_cm FROM sensor_readings
                    WHERE device_id = ? AND sensor_valid = 1
                    ORDER BY id DESC LIMIT 1
                    """,
                    (device_id,),
                ).fetchone()
                if not latest:
                    raise HTTPException(
                        status_code=400,
                        detail="No valid live ultrasonic reading available to calibrate. Connect the sensor or enter a distance manually.",
                    )
                measured_distance = float(
                    latest["distance_cm"] if latest["distance_cm"] is not None else latest["raw_distance_cm"]
                )

            empty_dist = float(cal["empty_distance_cm"])
            full_dist = float(cal["full_distance_cm"])
            if req.action == "set_empty":
                if measured_distance <= full_dist:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Empty distance ({measured_distance:.1f} cm) must be greater than full distance ({full_dist:.1f} cm).",
                    )
                empty_dist = round(measured_distance, 2)
                note = f"Empty point calibrated at {empty_dist:.1f} cm"
            else:
                if measured_distance >= empty_dist:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Full distance ({measured_distance:.1f} cm) must be less than empty distance ({empty_dist:.1f} cm).",
                    )
                if measured_distance < float(tank["blind_zone_cm"]):
                    raise HTTPException(
                        status_code=400,
                        detail=f"Full distance ({measured_distance:.1f} cm) falls inside the sensor blind zone ({float(tank['blind_zone_cm']):.1f} cm).",
                    )
                full_dist = round(measured_distance, 2)
                note = f"Full point calibrated at {full_dist:.1f} cm"

            conn.execute(
                """
                UPDATE calibration_settings
                SET empty_distance_cm = ?,
                    full_distance_cm = ?,
                    last_calibrated_at = ?,
                    calibration_valid = 1,
                    calibration_note = ?,
                    updated_at = ?
                WHERE device_id = ?
                """,
                (empty_dist, full_dist, now, note, now, device_id),
            )

        tank, cal = get_or_create_tank_and_cal(conn, device_id)
        out = row_to_tank_config_out(tank, cal)
        sync_payload = build_esp32_sync_payload(tank, cal)

    await ws_manager.send_to_device(device_id, sync_payload)
    await ws_manager.broadcast("tank_config", out.model_dump())
    return out


@router.get("/{device_id}/calculate-capacity")
def preview_capacity(
    tank_shape: str,
    tank_height_cm: float,
    tank_width_cm: float = 100.0,
    tank_length_cm: float = 100.0,
    tank_diameter_cm: float = 112.84,
) -> dict:
    liters = calculate_geometric_capacity_liters(
        tank_shape=tank_shape,
        tank_height_cm=tank_height_cm,
        tank_width_cm=tank_width_cm,
        tank_length_cm=tank_length_cm,
        tank_diameter_cm=tank_diameter_cm,
    )
    return {"capacity_liters": liters}
