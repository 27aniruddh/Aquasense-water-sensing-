export type SensorType = "AJ-SR04M" | "HC-SR04";
export type TankShape = "cylindrical" | "rectangular" | "square" | "custom";
export type ConnectionType = "wifi" | "ble" | "http" | "websocket" | "unknown";
export type NavPage =
  | "dashboard"
  | "live"
  | "device"
  | "tank"
  | "analytics"
  | "history"
  | "alerts"
  | "settings";

export interface CustomCalibrationPoint {
  height_cm: number;
  volume_liters: number;
}

export interface SensorProfile {
  name: string;
  rated_min_cm: number;
  rated_max_cm: number;
  default_blind_zone_cm: number;
  recommended_offset_cm: number;
  notes: string;
}

export interface TankConfig {
  device_id: string;
  tank_name: string;
  tank_shape: TankShape;
  sensor_type: SensorType;
  tank_height_cm: number;
  tank_width_cm: number;
  tank_length_cm: number;
  tank_diameter_cm: number;
  total_capacity_liters: number;
  sensor_offset_cm: number;
  min_measurable_cm: number;
  max_measurable_cm: number;
  blind_zone_cm: number;
  sampling_interval_ms: number;
  median_window: number;
  ema_enabled: boolean;
  ema_alpha: number;
  custom_table: CustomCalibrationPoint[];
  empty_distance_cm: number;
  full_distance_cm: number;
  calibration_valid: boolean;
  calibration_note: string;
  last_calibrated_at: string | null;
  updated_at: string;
}

export interface DeviceInfo {
  device_id: string;
  name: string;
  token_hint: string;
  sensor_type: SensorType | string;
  ip_address: string | null;
  mdns_host: string | null;
  ble_name: string | null;
  connection_type: ConnectionType | string;
  polling_interval_ms: number;
  is_active: boolean;
  status: "connected" | "disconnected" | string;
  last_seen: string | null;
  last_rssi: number | null;
  uptime_seconds: number | null;
  latency_ms: number | null;
  created_at: string;
  updated_at: string;
}

export interface SensorReading {
  distance_1_cm?: number | null;
  distance_2_cm?: number | null;
  ph?: number | null;
  ph_mv?: number | null;
  id?: number | null;
  device_id: string;
  timestamp: string;
  sensor_type: SensorType | string;
  distance_cm: number | null;
  raw_distance_cm?: number | null;
  ema_distance_cm?: number | null;
  water_height_cm: number | null;
  water_percentage: number | null;
  water_volume_liters: number | null;
  remaining_capacity_liters: number | null;
  total_capacity_liters: number;
  sensor_valid: boolean;
  sensor_status: string;
  error_reason?: string | null;
  status_label: string;
  status_color: "red" | "orange" | "blue" | "cyan" | "green" | "slate" | string;
  blind_zone_warning?: boolean;
  possible_overflow?: boolean;
  connection_type: string;
  wifi_rssi: number | null;
  uptime_seconds: number | null;
  is_stale?: boolean;
}

export interface AlertItem {
  id: number;
  device_id: string;
  rule_key: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "critical";
  water_percentage: number | null;
  distance_cm: number | null;
  acknowledged: boolean;
  acknowledged_at: string | null;
  triggered_at: string;
  resolved_at: string | null;
}

export interface NotificationItem {
  id: number;
  device_id: string;
  alert_id: number | null;
  title: string;
  message: string;
  severity: "info" | "warning" | "critical";
  category: string;
  is_read: boolean;
  created_at: string;
}

export interface AlertThresholds {
  critical_low_pct: number;
  low_pct: number;
  high_pct: number;
  full_pct: number;
  rapid_loss_pct_per_min: number;
  hysteresis_pct: number;
  cooldown_seconds: number;
}

export interface UserPreferences {
  theme: "light" | "dark" | "system";
  reduced_motion: boolean;
  sound_enabled: boolean;
  browser_notifications: boolean;
  muted_until: string | null;
  show_blind_zone: boolean;
  unit_system: "metric" | "imperial";
  wizard_completed: boolean;
  retention_days: number;
  preferred_connection_mode: "wifi" | "ble";
  alert_thresholds: AlertThresholds;
  updated_at: string;
}

export interface AnalyticsSummary {
  device_id: string;
  range_label: string;
  total_samples: number;
  valid_samples: number;
  invalid_samples: number;
  gap_count: number;
  reliable_coverage_pct: number;
  avg_percentage: number | null;
  min_percentage: number | null;
  max_percentage: number | null;
  estimated_consumption_liters: number;
  estimated_refill_liters: number;
  estimated_fill_rate_lph: number | null;
  estimated_drain_rate_lph: number | null;
  estimated_time_to_full_minutes: number | null;
  estimated_time_to_empty_minutes: number | null;
  trend_direction: "rising" | "falling" | "steady" | "insufficient_data";
  uncertainty_note: string;
  series: Array<{
    timestamp: string;
    water_percentage: number | null;
    distance_cm: number | null;
    water_height_cm: number | null;
    water_volume_liters: number | null;
    sensor_valid: boolean;
  }>;
  daily_usage: Array<{
    date: string;
    estimated_consumption_liters: number;
    estimated_refill_liters: number;
    avg_percentage: number;
    min_percentage: number;
    max_percentage: number;
    valid_samples: number;
  }>;
}

export interface ConnectionHistoryEntry {
  id: number;
  device_id: string;
  connection_type: string;
  event: string;
  detail: string | null;
  ip_address: string | null;
  latency_ms: number | null;
  wifi_rssi: number | null;
  timestamp: string;
}

export interface ProbeResult {
  reachable: boolean;
  host: string;
  latency_ms: number | null;
  quality: string;
  error?: string;
  device_status?: Record<string, unknown>;
  troubleshooting: string[];
}
