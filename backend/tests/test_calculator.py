"""Unit tests for AquaSense water-level calculations, filtering, blind zones, and analytics."""

from __future__ import annotations

import pytest

from app.calculator import (
    calculate_geometric_capacity_liters,
    classify_water_band,
    compute_analytics_summary,
    evaluate_sensor_reading,
)
from app.models import CustomCalibrationPoint


def _eval(
    distance_cm: float | None,
    *,
    sensor_reported_valid: bool = True,
    sensor_reported_status: str = "healthy",
    sensor_type: str = "AJ-SR04M",
    tank_shape: str = "cylindrical",
    total_capacity_liters: float = 1000.0,
    empty_distance_cm: float = 125.0,
    full_distance_cm: float = 25.0,
    min_measurable_cm: float = 20.0,
    max_measurable_cm: float = 150.0,
    blind_zone_cm: float = 20.0,
    median_window: int = 1,
    ema_enabled: bool = False,
    custom_table: list[CustomCalibrationPoint] | None = None,
    recent_valid: list[float] | None = None,
):
    return evaluate_sensor_reading(
        raw_distance_cm=distance_cm,
        sensor_reported_valid=sensor_reported_valid,
        sensor_reported_status=sensor_reported_status,
        sensor_type=sensor_type,
        tank_shape=tank_shape,
        total_capacity_liters=total_capacity_liters,
        empty_distance_cm=empty_distance_cm,
        full_distance_cm=full_distance_cm,
        min_measurable_cm=min_measurable_cm,
        max_measurable_cm=max_measurable_cm,
        blind_zone_cm=blind_zone_cm,
        median_window=median_window,
        ema_enabled=ema_enabled,
        ema_alpha=0.35,
        custom_table=custom_table or [],
        recent_valid_distances=recent_valid or [],
        prev_ema_distance=None,
    )


def test_empty_tank() -> None:
    res = _eval(125.0)
    assert res.sensor_valid is True
    assert res.sensor_status == "healthy"
    assert res.water_height_cm == 0.0
    assert res.water_percentage == 0.0
    assert res.water_volume_liters == 0.0
    assert res.remaining_capacity_liters == 1000.0
    assert res.status_label == "Critical"
    assert res.status_color == "red"


def test_full_tank() -> None:
    res = _eval(25.0)
    assert res.sensor_valid is True
    assert res.water_height_cm == 100.0
    assert res.water_percentage == 100.0
    assert res.water_volume_liters == 1000.0
    assert res.remaining_capacity_liters == 0.0
    assert res.possible_overflow is False
    assert res.status_label == "Full"
    assert res.status_color == "green"


def test_half_filled_tank() -> None:
    res = _eval(75.0)
    assert res.sensor_valid is True
    assert res.water_height_cm == 50.0
    assert res.water_percentage == 50.0
    assert res.water_volume_liters == 500.0
    assert res.remaining_capacity_liters == 500.0
    assert res.status_label == "Normal"
    assert res.status_color == "blue"


def test_quarter_and_high_tank_levels() -> None:
    q = _eval(100.0)
    assert q.water_percentage == 25.0
    assert q.water_volume_liters == 250.0
    assert q.status_label == "Low"
    assert q.status_color == "orange"

    high = _eval(35.0)
    assert high.water_percentage == 90.0
    assert high.water_volume_liters == 900.0
    assert high.status_label == "High"
    assert high.status_color == "cyan"


def test_invalid_echo_and_timeout() -> None:
    res_none = _eval(None, sensor_reported_valid=False, sensor_reported_status="timeout_no_echo")
    assert res_none.sensor_valid is False
    assert res_none.sensor_status == "timeout_no_echo"
    assert res_none.distance_cm is None
    assert res_none.water_percentage is None
    assert res_none.water_volume_liters is None

    res_zero = _eval(0.0)
    assert res_zero.sensor_valid is False
    assert res_zero.water_percentage is None


def test_sensor_blind_zone_aj_sr04m_and_hc_sr04() -> None:
    # AJ-SR04M physical blind zone is 20 cm -> 14.5 cm must be rejected
    aj = _eval(14.5, sensor_type="AJ-SR04M", blind_zone_cm=20.0, min_measurable_cm=20.0)
    assert aj.sensor_valid is False
    assert aj.sensor_status == "blind_zone_violation"
    assert aj.blind_zone_warning is True
    assert aj.water_percentage is None
    assert aj.water_volume_liters is None

    # HC-SR04 allows down to 2 cm -> 14.5 cm is valid when full mark is 10 cm
    hc = _eval(
        14.5,
        sensor_type="HC-SR04",
        blind_zone_cm=2.0,
        min_measurable_cm=2.0,
        full_distance_cm=10.0,
        empty_distance_cm=110.0,
    )
    assert hc.sensor_valid is True
    assert hc.blind_zone_warning is False
    assert hc.water_height_cm == 95.5


def test_abnormal_out_of_range_reading_604cm_rejected() -> None:
    res = _eval(604.0, max_measurable_cm=150.0)
    assert res.sensor_valid is False
    assert res.sensor_status == "out_of_range"
    assert res.distance_cm is None
    assert res.water_percentage is None


def test_overflow_above_full_mark_clamped_to_100() -> None:
    # 22 cm is outside 20 cm blind zone, but above 25 cm full calibration mark
    res = _eval(22.0, full_distance_cm=25.0, blind_zone_cm=20.0)
    assert res.sensor_valid is True
    assert res.water_percentage == 100.0
    assert res.water_volume_liters == 1000.0
    assert res.possible_overflow is True


def test_calibration_division_by_zero_guarded() -> None:
    res = _eval(50.0, empty_distance_cm=25.0, full_distance_cm=25.0)
    assert res.sensor_valid is False
    assert res.sensor_status == "calibration_error"
    assert res.water_percentage is None


def test_median_filter_rejects_single_spike() -> None:
    # Recent valid values around 75 cm, spike at 95 cm in median window 5 -> median stays ~75 cm
    res = _eval(95.0, median_window=5, recent_valid=[74.8, 75.0, 75.2, 74.9])
    assert res.sensor_valid is True
    assert res.distance_cm == 75.0
    assert res.water_percentage == 50.0


def test_custom_calibration_table_interpolation() -> None:
    table = [
        CustomCalibrationPoint(height_cm=0, volume_liters=0),
        CustomCalibrationPoint(height_cm=50, volume_liters=300),
        CustomCalibrationPoint(height_cm=100, volume_liters=1000),
    ]
    # Distance 100 cm -> water_height = 125 - 100 = 25 cm -> midpoint between (0,0) and (50,300) = 150 L
    res = _eval(100.0, tank_shape="custom", custom_table=table)
    assert res.sensor_valid is True
    assert res.water_height_cm == 25.0
    assert res.water_volume_liters == 150.0
    assert res.water_percentage == 15.0


def test_geometric_capacity_calculations() -> None:
    rect = calculate_geometric_capacity_liters("rectangular", 100, 100, 100, 0)
    assert rect == 1000.0
    cyl = calculate_geometric_capacity_liters("cylindrical", 100, 0, 0, 112.838)
    assert pytest.approx(cyl, abs=0.5) == 1000.0


def test_analytics_skips_consumption_across_disconnected_gap() -> None:
    rows = [
        {
            "timestamp": "2026-12-15T10:00:00Z",
            "water_percentage": 80.0,
            "distance_cm": 45.0,
            "water_height_cm": 80.0,
            "water_volume_liters": 800.0,
            "sensor_valid": 1,
        },
        {
            "timestamp": "2026-12-15T10:00:10Z",
            "water_percentage": 78.0,
            "distance_cm": 47.0,
            "water_height_cm": 78.0,
            "water_volume_liters": 780.0,
            "sensor_valid": 1,
        },
        {
            # Sensor fault / disconnected gap where level changed while offline
            "timestamp": "2026-12-15T10:00:20Z",
            "water_percentage": None,
            "distance_cm": None,
            "water_height_cm": None,
            "water_volume_liters": None,
            "sensor_valid": 0,
        },
        {
            "timestamp": "2026-12-15T10:30:00Z",
            "water_percentage": 40.0,
            "distance_cm": 85.0,
            "water_height_cm": 40.0,
            "water_volume_liters": 400.0,
            "sensor_valid": 1,
        },
    ]
    summary = compute_analytics_summary(
        device_id="AQUASENSE_001",
        range_label="1h",
        rows=rows,
        total_capacity_liters=1000.0,
        gap_threshold_seconds=120,
    )
    # Only the continuous 800 -> 780 drop (20 L) is counted, NOT the 780 -> 400 drop across the invalid/disconnected gap!
    assert summary.estimated_consumption_liters == 20.0
    assert summary.gap_count == 1
    assert summary.invalid_samples == 1


def test_color_bands() -> None:
    assert classify_water_band(5) == ("Critical", "red")
    assert classify_water_band(20) == ("Low", "orange")
    assert classify_water_band(55) == ("Normal", "blue")
    assert classify_water_band(85) == ("High", "cyan")
    assert classify_water_band(95) == ("Nearly Full", "green")
    assert classify_water_band(99) == ("Full", "green")
