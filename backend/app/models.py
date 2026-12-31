"""Pydantic schemas and canonical sensor profile definitions."""

from __future__ import annotations

from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class SensorType(str, Enum):
    AJ_SR04M = "AJ-SR04M"
    HC_SR04 = "HC-SR04"


class TankShape(str, Enum):
    CYLINDRICAL = "cylindrical"
    RECTANGULAR = "rectangular"
    SQUARE = "square"
    CUSTOM = "custom"


class ConnectionType(str, Enum):
    WIFI = "wifi"
    BLE = "ble"
    SERIAL = "serial"
    HTTP = "http"
    WEBSOCKET = "websocket"
    UNKNOWN = "unknown"


SENSOR_PROFILES: dict[str, dict[str, float | str]] = {
    SensorType.AJ_SR04M.value: {
        "name": "AJ-SR04M Waterproof Ultrasonic",
        "rated_min_cm": 20.0,
        "rated_max_cm": 800.0,
        "default_blind_zone_cm": 20.0,
        "recommended_offset_cm": 25.0,
        "notes": "Waterproof transducer (~20 cm physical blind zone). Mount 25-30 cm above max water level.",
    },
    SensorType.HC_SR04.value: {
        "name": "HC-SR04 Standard Ultrasonic",
        "rated_min_cm": 2.0,
        "rated_max_cm": 400.0,
        "default_blind_zone_cm": 2.0,
        "recommended_offset_cm": 15.0,
        "notes": "Open-air non-waterproof ultrasonic sensor (~2 cm blind zone, max 400 cm).",
    },
}


class CustomCalibrationPoint(BaseModel):
    height_cm: float = Field(..., ge=0.0, le=2000.0)
    volume_liters: float = Field(..., ge=0.0, le=1_000_000.0)


class TankConfigUpdate(BaseModel):
    device_id: str = Field(default="AQUASENSE_001", min_length=2, max_length=64)
    tank_name: str = Field(default="Main Overhead Tank", min_length=1, max_length=100)
    tank_shape: TankShape = TankShape.CYLINDRICAL
    sensor_type: SensorType = SensorType.AJ_SR04M
    tank_height_cm: float = Field(default=100.0, gt=0.0, le=2000.0)
    tank_width_cm: float = Field(default=100.0, gt=0.0, le=2000.0)
    tank_length_cm: float = Field(default=100.0, gt=0.0, le=2000.0)
    tank_diameter_cm: float = Field(default=112.84, gt=0.0, le=2000.0)
    total_capacity_liters: float = Field(default=1000.0, gt=0.0, le=1_000_000.0)
    sensor_offset_cm: float = Field(default=25.0, ge=0.0, le=500.0)
    min_measurable_cm: float = Field(default=20.0, ge=1.0, le=500.0)
    max_measurable_cm: float = Field(default=150.0, gt=1.0, le=800.0)
    blind_zone_cm: float = Field(default=20.0, ge=0.0, le=200.0)
    sampling_interval_ms: int = Field(default=2000, ge=500, le=300_000)
    median_window: int = Field(default=5, ge=1, le=15)
    ema_enabled: bool = True
    ema_alpha: float = Field(default=0.35, gt=0.0, le=1.0)
    custom_table: list[CustomCalibrationPoint] = Field(default_factory=list)
    empty_distance_cm: Optional[float] = Field(default=None, gt=0.0, le=1000.0)
    full_distance_cm: Optional[float] = Field(default=None, gt=0.0, le=1000.0)


class TankConfigOut(BaseModel):
    device_id: str
    tank_name: str
    tank_shape: TankShape
    sensor_type: SensorType
    tank_height_cm: float
    tank_width_cm: float
    tank_length_cm: float
    tank_diameter_cm: float
    total_capacity_liters: float
    sensor_offset_cm: float
    min_measurable_cm: float
    max_measurable_cm: float
    blind_zone_cm: float
    sampling_interval_ms: int
    median_window: int
    ema_enabled: bool
    ema_alpha: float
    custom_table: list[CustomCalibrationPoint]
    empty_distance_cm: float
    full_distance_cm: float
    calibration_valid: bool
    calibration_note: str
    last_calibrated_at: Optional[str] = None
    updated_at: str


class CalibrationActionRequest(BaseModel):
    device_id: str = Field(default="AQUASENSE_001", min_length=2, max_length=64)
    action: Literal["set_empty", "set_full", "reset"]
    distance_cm: Optional[float] = Field(default=None, gt=0.0, le=800.0)


class DeviceRegisterRequest(BaseModel):
    device_id: str = Field(..., min_length=2, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    name: str = Field(default="AquaSense Tank Sensor", min_length=1, max_length=100)
    sensor_type: SensorType = SensorType.AJ_SR04M
    ip_address: Optional[str] = Field(default=None, max_length=128)
    mdns_host: Optional[str] = Field(default="aquasense.local", max_length=128)
    ble_name: Optional[str] = Field(default="AquaSense-ESP32", max_length=64)
    connection_type: ConnectionType = ConnectionType.WIFI
    polling_interval_ms: int = Field(default=2000, ge=500, le=300_000)


class DeviceUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    sensor_type: Optional[SensorType] = None
    ip_address: Optional[str] = Field(default=None, max_length=128)
    mdns_host: Optional[str] = Field(default=None, max_length=128)
    ble_name: Optional[str] = Field(default=None, max_length=64)
    connection_type: Optional[ConnectionType] = None
    polling_interval_ms: Optional[int] = Field(default=None, ge=500, le=300_000)


class DeviceOut(BaseModel):
    device_id: str
    name: str
    token_hint: str
    sensor_type: str
    ip_address: Optional[str] = None
    mdns_host: Optional[str] = None
    ble_name: Optional[str] = None
    connection_type: str
    polling_interval_ms: int
    is_active: bool
    status: str
    last_seen: Optional[str] = None
    last_rssi: Optional[int] = None
    uptime_seconds: Optional[int] = None
    latency_ms: Optional[float] = None
    created_at: str
    updated_at: str


class DeviceTokenOut(BaseModel):
    device_id: str
    token: str
    token_hint: str
    created_at: str


class SensorChannels(BaseModel):
    distance_1_cm: Optional[float] = Field(default=None, ge=0, le=2000)
    distance_2_cm: Optional[float] = Field(default=None, ge=0, le=2000)
    ph: Optional[float] = Field(default=None, ge=0, le=14)
    ph_mv: Optional[float] = Field(default=None, ge=0, le=3300)


class ReadingIngest(SensorChannels):
    device_id: str = Field(default="AQUASENSE_001", min_length=2, max_length=64)
    sensor_type: SensorType = SensorType.AJ_SR04M
    distance_cm: Optional[float] = Field(default=None, le=2000.0)
    raw_distance_cm: Optional[float] = Field(default=None, le=2000.0)
    water_height_cm: Optional[float] = None
    water_percentage: Optional[float] = None
    water_volume_liters: Optional[float] = None
    remaining_capacity_liters: Optional[float] = None
    sensor_valid: bool = True
    sensor_status: str = Field(default="healthy", max_length=64)
    error_reason: Optional[str] = Field(default=None, max_length=255)
    connection_type: ConnectionType = ConnectionType.WIFI
    wifi_rssi: Optional[int] = Field(default=None, ge=-120, le=0)
    uptime_seconds: Optional[int] = Field(default=None, ge=0)
    persist: bool = True

    @field_validator("distance_cm", "raw_distance_cm", mode="before")
    @classmethod
    def sanitize_nan(cls, value: object) -> object:
        if isinstance(value, float) and (value != value):  # NaN check
            return None
        return value


class ReadingOut(SensorChannels):
    id: Optional[int] = None
    device_id: str
    timestamp: str
    sensor_type: str
    distance_cm: Optional[float] = None
    raw_distance_cm: Optional[float] = None
    ema_distance_cm: Optional[float] = None
    water_height_cm: Optional[float] = None
    water_percentage: Optional[float] = None
    water_volume_liters: Optional[float] = None
    remaining_capacity_liters: Optional[float] = None
    total_capacity_liters: float
    sensor_valid: bool
    sensor_status: str
    error_reason: Optional[str] = None
    status_label: str
    status_color: str
    blind_zone_warning: bool = False
    possible_overflow: bool = False
    connection_type: str
    wifi_rssi: Optional[int] = None
    uptime_seconds: Optional[int] = None
    is_stale: bool = False


class AlertThresholds(BaseModel):
    critical_low_pct: float = Field(default=10.0, ge=0.0, le=100.0)
    low_pct: float = Field(default=25.0, ge=0.0, le=100.0)
    high_pct: float = Field(default=90.0, ge=0.0, le=100.0)
    full_pct: float = Field(default=98.0, ge=0.0, le=100.0)
    rapid_loss_pct_per_min: float = Field(default=8.0, gt=0.0, le=100.0)
    hysteresis_pct: float = Field(default=3.0, ge=0.5, le=20.0)
    cooldown_seconds: int = Field(default=300, ge=10, le=86400)


class AlertOut(BaseModel):
    id: int
    device_id: str
    rule_key: str
    title: str
    message: str
    severity: Literal["info", "warning", "critical"]
    water_percentage: Optional[float] = None
    distance_cm: Optional[float] = None
    acknowledged: bool
    acknowledged_at: Optional[str] = None
    triggered_at: str
    resolved_at: Optional[str] = None


class NotificationOut(BaseModel):
    id: int
    device_id: str
    alert_id: Optional[int] = None
    title: str
    message: str
    severity: Literal["info", "warning", "critical"]
    category: str
    is_read: bool
    created_at: str


class UserPreferencesUpdate(BaseModel):
    theme: Optional[Literal["light", "dark", "system"]] = None
    reduced_motion: Optional[bool] = None
    sound_enabled: Optional[bool] = None
    browser_notifications: Optional[bool] = None
    muted_until: Optional[str] = None
    show_blind_zone: Optional[bool] = None
    unit_system: Optional[Literal["metric", "imperial"]] = None
    wizard_completed: Optional[bool] = None
    retention_days: Optional[int] = Field(default=None, ge=1, le=3650)
    preferred_connection_mode: Optional[Literal["wifi", "ble"]] = None
    alert_thresholds: Optional[AlertThresholds] = None


class UserPreferencesOut(BaseModel):
    theme: str
    reduced_motion: bool
    sound_enabled: bool
    browser_notifications: bool
    muted_until: Optional[str] = None
    show_blind_zone: bool
    unit_system: str
    wizard_completed: bool
    retention_days: int
    preferred_connection_mode: str
    alert_thresholds: AlertThresholds
    updated_at: str


class AnalyticsSeriesPoint(BaseModel):
    timestamp: str
    water_percentage: Optional[float] = None
    distance_cm: Optional[float] = None
    water_height_cm: Optional[float] = None
    water_volume_liters: Optional[float] = None
    sensor_valid: bool


class DailyUsageBucket(BaseModel):
    date: str
    estimated_consumption_liters: float
    estimated_refill_liters: float
    avg_percentage: float
    min_percentage: float
    max_percentage: float
    valid_samples: int


class AnalyticsSummaryOut(BaseModel):
    device_id: str
    range_label: str
    total_samples: int
    valid_samples: int
    invalid_samples: int
    gap_count: int
    reliable_coverage_pct: float
    avg_percentage: Optional[float] = None
    min_percentage: Optional[float] = None
    max_percentage: Optional[float] = None
    estimated_consumption_liters: float
    estimated_refill_liters: float
    estimated_fill_rate_lph: Optional[float] = None
    estimated_drain_rate_lph: Optional[float] = None
    estimated_time_to_full_minutes: Optional[float] = None
    estimated_time_to_empty_minutes: Optional[float] = None
    trend_direction: Literal["rising", "falling", "steady", "insufficient_data"]
    uncertainty_note: str
    series: list[AnalyticsSeriesPoint]
    daily_usage: list[DailyUsageBucket]
