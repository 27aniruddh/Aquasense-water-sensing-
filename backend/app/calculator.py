"""Single source of truth for water-level calculations, filtering, and analytics."""

from __future__ import annotations

import math
import statistics
from dataclasses import dataclass
from datetime import datetime
from typing import Iterable, Optional

from .models import (
    AnalyticsSeriesPoint,
    AnalyticsSummaryOut,
    CustomCalibrationPoint,
    DailyUsageBucket,
    SENSOR_PROFILES,
    SensorType,
    TankShape,
)


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def parse_iso(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def calculate_geometric_capacity_liters(
    tank_shape: str,
    tank_height_cm: float,
    tank_width_cm: float,
    tank_length_cm: float,
    tank_diameter_cm: float,
    custom_table: list[CustomCalibrationPoint] | None = None,
) -> float:
    """Compute theoretical tank volume in litres from physical geometry."""
    if tank_height_cm <= 0:
        return 0.0
    if tank_shape == TankShape.CYLINDRICAL.value:
        radius = max(0.0, tank_diameter_cm) / 2.0
        return round((math.pi * radius * radius * tank_height_cm) / 1000.0, 2)
    if tank_shape == TankShape.RECTANGULAR.value:
        return round((max(0.0, tank_width_cm) * max(0.0, tank_length_cm) * tank_height_cm) / 1000.0, 2)
    if tank_shape == TankShape.SQUARE.value:
        return round((max(0.0, tank_width_cm) * max(0.0, tank_width_cm) * tank_height_cm) / 1000.0, 2)
    if tank_shape == TankShape.CUSTOM.value and custom_table:
        return round(max(pt.volume_liters for pt in custom_table), 2)
    return 0.0


def interpolate_custom_volume(
    water_height_cm: float, custom_table: list[CustomCalibrationPoint]
) -> float:
    """Linearly interpolate water volume from a sorted calibration table."""
    if not custom_table:
        return 0.0
    pts = sorted(custom_table, key=lambda p: p.height_cm)
    if water_height_cm <= pts[0].height_cm:
        return round(pts[0].volume_liters, 2)
    if water_height_cm >= pts[-1].height_cm:
        return round(pts[-1].volume_liters, 2)
    for i in range(len(pts) - 1):
        h0, v0 = pts[i].height_cm, pts[i].volume_liters
        h1, v1 = pts[i + 1].height_cm, pts[i + 1].volume_liters
        if h0 <= water_height_cm <= h1:
            if abs(h1 - h0) < 1e-9:
                return round(v1, 2)
            ratio = (water_height_cm - h0) / (h1 - h0)
            return round(v0 + ratio * (v1 - v0), 2)
    return round(pts[-1].volume_liters, 2)


def apply_median_filter(
    recent_valid_distances: Iterable[float], new_distance: float, window_size: int
) -> float:
    """Apply median filtering across up to `window_size` recent valid readings."""
    if window_size <= 1:
        return round(new_distance, 2)
    tail = list(recent_valid_distances)[-(window_size - 1) :]
    tail.append(new_distance)
    return round(float(statistics.median(tail)), 2)


def apply_ema(prev_ema: Optional[float], current_distance: float, alpha: float) -> float:
    """Apply optional exponential moving average smoothing."""
    if prev_ema is None or not math.isfinite(prev_ema):
        return round(current_distance, 2)
    alpha_clamped = clamp(alpha, 0.05, 1.0)
    return round(alpha_clamped * current_distance + (1.0 - alpha_clamped) * prev_ema, 2)


def classify_water_band(percentage: float) -> tuple[str, str]:
    """Return (status_label, status_color) matching AquaSense design palette."""
    pct = clamp(percentage, 0.0, 100.0)
    if pct <= 10.0:
        return "Critical", "red"
    if pct <= 25.0:
        return "Low", "orange"
    if pct <= 75.0:
        return "Normal", "blue"
    if pct <= 90.0:
        return "High", "cyan"
    if pct >= 98.0:
        return "Full", "green"
    return "Nearly Full", "green"


@dataclass
class EvaluatedReading:
    sensor_valid: bool
    sensor_status: str
    error_reason: Optional[str]
    raw_distance_cm: Optional[float]
    distance_cm: Optional[float]
    ema_distance_cm: Optional[float]
    water_height_cm: Optional[float]
    water_percentage: Optional[float]
    water_volume_liters: Optional[float]
    remaining_capacity_liters: Optional[float]
    status_label: str
    status_color: str
    blind_zone_warning: bool
    possible_overflow: bool


def evaluate_sensor_reading(
    *,
    raw_distance_cm: Optional[float],
    sensor_reported_valid: bool,
    sensor_reported_status: str,
    sensor_type: str,
    tank_shape: str,
    total_capacity_liters: float,
    empty_distance_cm: float,
    full_distance_cm: float,
    min_measurable_cm: float,
    max_measurable_cm: float,
    blind_zone_cm: float,
    median_window: int,
    ema_enabled: bool,
    ema_alpha: float,
    custom_table: list[CustomCalibrationPoint],
    recent_valid_distances: list[float],
    prev_ema_distance: Optional[float],
    error_reason: Optional[str] = None,
) -> EvaluatedReading:
    """Validate ultrasonic distance and compute authoritative water metrics."""

    profile = SENSOR_PROFILES.get(sensor_type, SENSOR_PROFILES[SensorType.AJ_SR04M.value])
    rated_min = float(profile["rated_min_cm"])
    rated_max = float(profile["rated_max_cm"])

    # 1. Calibration & tank sanity checks (prevent div-by-zero / invalid tank dimensions)
    if (
        total_capacity_liters <= 0
        or not math.isfinite(empty_distance_cm)
        or not math.isfinite(full_distance_cm)
        or empty_distance_cm <= full_distance_cm
    ):
        return EvaluatedReading(
            sensor_valid=False,
            sensor_status="calibration_error",
            error_reason="Invalid tank calibration: empty distance must be greater than full distance and capacity > 0.",
            raw_distance_cm=raw_distance_cm,
            distance_cm=None,
            ema_distance_cm=None,
            water_height_cm=None,
            water_percentage=None,
            water_volume_liters=None,
            remaining_capacity_liters=None,
            status_label="Calibration Error",
            status_color="red",
            blind_zone_warning=False,
            possible_overflow=False,
        )

    if tank_shape == TankShape.CUSTOM.value and len(custom_table) < 2:
        return EvaluatedReading(
            sensor_valid=False,
            sensor_status="calibration_error",
            error_reason="Custom tank shape requires at least two (height_cm, volume_liters) calibration points.",
            raw_distance_cm=raw_distance_cm,
            distance_cm=None,
            ema_distance_cm=None,
            water_height_cm=None,
            water_percentage=None,
            water_volume_liters=None,
            remaining_capacity_liters=None,
            status_label="Calibration Error",
            status_color="red",
            blind_zone_warning=False,
            possible_overflow=False,
        )

    # 2. Failed echo / timeout / explicitly invalid reading from firmware
    if (
        not sensor_reported_valid
        or raw_distance_cm is None
        or not math.isfinite(raw_distance_cm)
        or raw_distance_cm <= 0.0
    ):
        status = (
            sensor_reported_status
            if sensor_reported_status and sensor_reported_status != "healthy"
            else "timeout_no_echo"
        )
        reason = error_reason or "Sensor echo timeout or no valid ultrasonic reflection received."
        return EvaluatedReading(
            sensor_valid=False,
            sensor_status=status,
            error_reason=reason,
            raw_distance_cm=raw_distance_cm if (raw_distance_cm is not None and math.isfinite(raw_distance_cm)) else None,
            distance_cm=None,
            ema_distance_cm=None,
            water_height_cm=None,
            water_percentage=None,
            water_volume_liters=None,
            remaining_capacity_liters=None,
            status_label="Sensor Fault",
            status_color="slate",
            blind_zone_warning=(status == "blind_zone_violation"),
            possible_overflow=False,
        )

    # 3. Physical blind zone check (never fabricate readings inside blind zone)
    effective_min = max(blind_zone_cm, min_measurable_cm, rated_min)
    if raw_distance_cm < effective_min:
        return EvaluatedReading(
            sensor_valid=False,
            sensor_status="blind_zone_violation",
            error_reason=(
                f"Measured distance {raw_distance_cm:.1f} cm is inside the {sensor_type} "
                f"blind zone (< {effective_min:.1f} cm). Reading rejected."
            ),
            raw_distance_cm=round(raw_distance_cm, 2),
            distance_cm=None,
            ema_distance_cm=None,
            water_height_cm=None,
            water_percentage=None,
            water_volume_liters=None,
            remaining_capacity_liters=None,
            status_label="Blind Zone",
            status_color="orange",
            blind_zone_warning=True,
            possible_overflow=False,
        )

    # 4. Out-of-range / abnormal reading rejection (e.g., spurious 604 cm outside configured range)
    effective_max = min(max_measurable_cm, rated_max)
    if raw_distance_cm > effective_max:
        return EvaluatedReading(
            sensor_valid=False,
            sensor_status="out_of_range",
            error_reason=(
                f"Abnormal distance {raw_distance_cm:.1f} cm exceeds configured maximum range "
                f"({effective_max:.1f} cm). Reading rejected."
            ),
            raw_distance_cm=round(raw_distance_cm, 2),
            distance_cm=None,
            ema_distance_cm=None,
            water_height_cm=None,
            water_percentage=None,
            water_volume_liters=None,
            remaining_capacity_liters=None,
            status_label="Out of Range",
            status_color="red",
            blind_zone_warning=False,
            possible_overflow=False,
        )

    # 5. Noise filtering (Median + optional Exponential Moving Average)
    median_distance = apply_median_filter(recent_valid_distances, raw_distance_cm, median_window)
    ema_distance = (
        apply_ema(prev_ema_distance, median_distance, ema_alpha)
        if ema_enabled
        else median_distance
    )
    effective_distance = ema_distance if ema_enabled else median_distance

    # 6. Core water height, percentage, and volume math (Section 6)
    calibrated_span = empty_distance_cm - full_distance_cm
    raw_water_height = empty_distance_cm - effective_distance
    water_height_cm = round(clamp(raw_water_height, 0.0, calibrated_span), 2)

    if tank_shape == TankShape.CUSTOM.value and custom_table:
        water_volume_liters = round(
            clamp(interpolate_custom_volume(water_height_cm, custom_table), 0.0, total_capacity_liters),
            2,
        )
        water_percentage = round(
            clamp((water_volume_liters / total_capacity_liters) * 100.0, 0.0, 100.0),
            2,
        )
    else:
        raw_pct = ((empty_distance_cm - effective_distance) / calibrated_span) * 100.0
        water_percentage = round(clamp(raw_pct, 0.0, 100.0), 2)
        water_volume_liters = round((water_percentage / 100.0) * total_capacity_liters, 2)

    remaining_capacity_liters = round(max(0.0, total_capacity_liters - water_volume_liters), 2)
    possible_overflow = effective_distance < full_distance_cm
    status_label, status_color = classify_water_band(water_percentage)

    return EvaluatedReading(
        sensor_valid=True,
        sensor_status="healthy",
        error_reason=None,
        raw_distance_cm=round(raw_distance_cm, 2),
        distance_cm=round(effective_distance, 2),
        ema_distance_cm=round(ema_distance, 2),
        water_height_cm=water_height_cm,
        water_percentage=water_percentage,
        water_volume_liters=water_volume_liters,
        remaining_capacity_liters=remaining_capacity_liters,
        status_label=status_label,
        status_color=status_color,
        blind_zone_warning=False,
        possible_overflow=possible_overflow,
    )


def compute_analytics_summary(
    *,
    device_id: str,
    range_label: str,
    rows: list[dict],
    total_capacity_liters: float,
    gap_threshold_seconds: int = 120,
) -> AnalyticsSummaryOut:
    """Compute consumption, fill/drain rates, coverage, and ETA without bridging invalid gaps."""
    total_samples = len(rows)
    valid_rows = [r for r in rows if bool(r["sensor_valid"]) and r["water_percentage"] is not None]
    valid_samples = len(valid_rows)
    invalid_samples = total_samples - valid_samples

    series = [
        AnalyticsSeriesPoint(
            timestamp=r["timestamp"],
            water_percentage=r["water_percentage"],
            distance_cm=r["distance_cm"],
            water_height_cm=r["water_height_cm"],
            water_volume_liters=r["water_volume_liters"],
            sensor_valid=bool(r["sensor_valid"]),
        )
        for r in rows
    ]

    if valid_samples == 0:
        return AnalyticsSummaryOut(
            device_id=device_id,
            range_label=range_label,
            total_samples=total_samples,
            valid_samples=0,
            invalid_samples=invalid_samples,
            gap_count=0,
            reliable_coverage_pct=0.0,
            avg_percentage=None,
            min_percentage=None,
            max_percentage=None,
            estimated_consumption_liters=0.0,
            estimated_refill_liters=0.0,
            estimated_fill_rate_lph=None,
            estimated_drain_rate_lph=None,
            estimated_time_to_full_minutes=None,
            estimated_time_to_empty_minutes=None,
            trend_direction="insufficient_data",
            uncertainty_note=(
                "No valid ultrasonic readings in the selected range. Flow estimates require "
                "continuous valid water-level measurements."
            ),
            series=series,
            daily_usage=[],
        )

    pcts = [float(r["water_percentage"]) for r in valid_rows]
    avg_pct = round(sum(pcts) / len(pcts), 2)
    min_pct = round(min(pcts), 2)
    max_pct = round(max(pcts), 2)

    estimated_consumption = 0.0
    estimated_refill = 0.0
    gap_count = 0
    reliable_seconds = 0.0
    total_span_seconds = 0.0
    daily_map: dict[str, dict] = {}

    if len(rows) >= 2:
        total_span_seconds = max(
            1.0, (parse_iso(rows[-1]["timestamp"]) - parse_iso(rows[0]["timestamp"])).total_seconds()
        )

    for r in valid_rows:
        day_key = r["timestamp"][:10]
        bucket = daily_map.setdefault(
            day_key,
            {"cons": 0.0, "refill": 0.0, "pcts": [], "count": 0},
        )
        bucket["pcts"].append(float(r["water_percentage"]))
        bucket["count"] += 1

    # Walk full sequence in chronological order; do NOT compute delta across invalid rows or gaps!
    prev_valid_row: Optional[dict] = None
    saw_invalid_between = False
    for r in rows:
        if not bool(r["sensor_valid"]) or r["water_volume_liters"] is None:
            saw_invalid_between = True
            continue
        if prev_valid_row is not None:
            dt = (parse_iso(r["timestamp"]) - parse_iso(prev_valid_row["timestamp"])).total_seconds()
            if saw_invalid_between or dt > gap_threshold_seconds or dt < 0:
                gap_count += 1
            else:
                reliable_seconds += dt
                delta_l = float(r["water_volume_liters"]) - float(prev_valid_row["water_volume_liters"])
                # Apply tiny 0.5 L deadband to avoid sensor jitter inflating consumption
                day_key = r["timestamp"][:10]
                if delta_l < -0.5:
                    estimated_consumption += abs(delta_l)
                    daily_map[day_key]["cons"] += abs(delta_l)
                elif delta_l > 0.5:
                    estimated_refill += delta_l
                    daily_map[day_key]["refill"] += delta_l
        prev_valid_row = r
        saw_invalid_between = False

    reliable_coverage = (
        round(clamp((reliable_seconds / total_span_seconds) * 100.0, 0.0, 100.0), 1)
        if total_span_seconds > 0
        else (100.0 if valid_samples == 1 else 0.0)
    )

    # Trend & ETA from the most recent continuous valid window (last <= 10 continuous valid points)
    recent_continuous: list[dict] = []
    for r in reversed(rows):
        if not bool(r["sensor_valid"]) or r["water_volume_liters"] is None:
            break
        if recent_continuous:
            dt = (parse_iso(recent_continuous[-1]["timestamp"]) - parse_iso(r["timestamp"])).total_seconds()
            if dt > gap_threshold_seconds or dt <= 0:
                break
        recent_continuous.append(r)
        if len(recent_continuous) >= 12:
            break
    recent_continuous.reverse()

    fill_rate_lph: Optional[float] = None
    drain_rate_lph: Optional[float] = None
    eta_full_min: Optional[float] = None
    eta_empty_min: Optional[float] = None
    trend_direction: str = "insufficient_data"

    if len(recent_continuous) >= 4:
        t0 = parse_iso(recent_continuous[0]["timestamp"])
        xs = [(parse_iso(r["timestamp"]) - t0).total_seconds() / 3600.0 for r in recent_continuous]
        ys = [float(r["water_volume_liters"]) for r in recent_continuous]
        span_hours = xs[-1] - xs[0]
        if span_hours >= (10.0 / 3600.0):  # at least 10 seconds of continuous readings
            x_mean = sum(xs) / len(xs)
            y_mean = sum(ys) / len(ys)
            denom = sum((x - x_mean) ** 2 for x in xs)
            if denom > 1e-12:
                slope_lph = sum((x - x_mean) * (y - y_mean) for x, y in zip(xs, ys)) / denom
                # Check R^2 / stability so erratic oscillations do not produce misleading ETAs
                ss_tot = sum((y - y_mean) ** 2 for y in ys)
                ss_res = sum((y - (y_mean + slope_lph * (x - x_mean))) ** 2 for x, y in zip(xs, ys))
                r_squared = 1.0 - (ss_res / ss_tot) if ss_tot > 1e-6 else 1.0
                current_vol = ys[-1]

                if abs(slope_lph) < 2.0:
                    trend_direction = "steady"
                elif r_squared >= 0.65 and slope_lph > 0:
                    trend_direction = "rising"
                    fill_rate_lph = round(slope_lph, 2)
                    remaining_to_full = max(0.0, total_capacity_liters - current_vol)
                    if remaining_to_full > 0 and slope_lph > 0.5:
                        eta_full_min = round((remaining_to_full / slope_lph) * 60.0, 1)
                elif r_squared >= 0.65 and slope_lph < 0:
                    trend_direction = "falling"
                    drain_rate_lph = round(abs(slope_lph), 2)
                    if current_vol > 0 and abs(slope_lph) > 0.5:
                        eta_empty_min = round((current_vol / abs(slope_lph)) * 60.0, 1)
                else:
                    trend_direction = "insufficient_data"

    daily_usage = [
        DailyUsageBucket(
            date=day,
            estimated_consumption_liters=round(vals["cons"], 2),
            estimated_refill_liters=round(vals["refill"], 2),
            avg_percentage=round(sum(vals["pcts"]) / len(vals["pcts"]), 2),
            min_percentage=round(min(vals["pcts"]), 2),
            max_percentage=round(max(vals["pcts"]), 2),
            valid_samples=vals["count"],
        )
        for day, vals in sorted(daily_map.items())
    ]

    uncertainty_parts = [
        "Estimated from ultrasonic water-level changes (not a direct pipe flow meter)."
    ]
    if gap_count > 0 or invalid_samples > 0:
        uncertainty_parts.append(
            f"{gap_count} disconnected/gap interval(s) and {invalid_samples} invalid reading(s) "
            "were excluded from consumption totals."
        )

    return AnalyticsSummaryOut(
        device_id=device_id,
        range_label=range_label,
        total_samples=total_samples,
        valid_samples=valid_samples,
        invalid_samples=invalid_samples,
        gap_count=gap_count,
        reliable_coverage_pct=reliable_coverage,
        avg_percentage=avg_pct,
        min_percentage=min_pct,
        max_percentage=max_pct,
        estimated_consumption_liters=round(estimated_consumption, 2),
        estimated_refill_liters=round(estimated_refill, 2),
        estimated_fill_rate_lph=fill_rate_lph,
        estimated_drain_rate_lph=drain_rate_lph,
        estimated_time_to_full_minutes=eta_full_min,
        estimated_time_to_empty_minutes=eta_empty_min,
        trend_direction=trend_direction,
        uncertainty_note=" ".join(uncertainty_parts),
        series=series,
        daily_usage=daily_usage,
    )
