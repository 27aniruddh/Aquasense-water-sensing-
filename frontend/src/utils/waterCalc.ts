import type {
  CustomCalibrationPoint,
  SensorProfile,
  SensorReading,
  SensorType,
  TankConfig,
} from "../types/aquasense";

export const SENSOR_PROFILES: Record<SensorType, SensorProfile> = {
  "AJ-SR04M": {
    name: "AJ-SR04M Waterproof Ultrasonic",
    rated_min_cm: 20,
    rated_max_cm: 800,
    default_blind_zone_cm: 20,
    recommended_offset_cm: 25,
    notes: "Waterproof ultrasonic probe (~20 cm blind zone). Mount 25–30 cm above full water level.",
  },
  "HC-SR04": {
    name: "HC-SR04 Standard Ultrasonic",
    rated_min_cm: 2,
    rated_max_cm: 400,
    default_blind_zone_cm: 2,
    recommended_offset_cm: 15,
    notes: "Standard open-air ultrasonic sensor (~2 cm blind zone, up to 400 cm range).",
  },
};

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function classifyWaterBand(percentage: number): {
  label: string;
  color: "red" | "orange" | "blue" | "cyan" | "green";
} {
  const pct = clamp(percentage, 0, 100);
  if (pct <= 10) return { label: "Critical", color: "red" };
  if (pct <= 25) return { label: "Low", color: "orange" };
  if (pct <= 75) return { label: "Normal", color: "blue" };
  if (pct <= 90) return { label: "High", color: "cyan" };
  if (pct >= 98) return { label: "Full", color: "green" };
  return { label: "Nearly Full", color: "green" };
}

export function calculateGeometricCapacityLiters(
  shape: TankConfig["tank_shape"],
  heightCm: number,
  widthCm: number,
  lengthCm: number,
  diameterCm: number,
  customTable: CustomCalibrationPoint[] = []
): number {
  if (heightCm <= 0) return 0;
  if (shape === "cylindrical") {
    const r = Math.max(0, diameterCm) / 2;
    return Number(((Math.PI * r * r * heightCm) / 1000).toFixed(2));
  }
  if (shape === "rectangular") {
    return Number(((Math.max(0, widthCm) * Math.max(0, lengthCm) * heightCm) / 1000).toFixed(2));
  }
  if (shape === "square") {
    return Number(((Math.max(0, widthCm) * Math.max(0, widthCm) * heightCm) / 1000).toFixed(2));
  }
  if (shape === "custom" && customTable.length > 0) {
    return Number(Math.max(...customTable.map((p) => p.volume_liters)).toFixed(2));
  }
  return 0;
}

export function interpolateCustomVolume(
  waterHeightCm: number,
  customTable: CustomCalibrationPoint[]
): number {
  if (customTable.length === 0) return 0;
  const pts = [...customTable].sort((a, b) => a.height_cm - b.height_cm);
  if (waterHeightCm <= pts[0].height_cm) return Number(pts[0].volume_liters.toFixed(2));
  if (waterHeightCm >= pts[pts.length - 1].height_cm) {
    return Number(pts[pts.length - 1].volume_liters.toFixed(2));
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    if (waterHeightCm >= p0.height_cm && waterHeightCm <= p1.height_cm) {
      const span = p1.height_cm - p0.height_cm;
      if (Math.abs(span) < 1e-9) return Number(p1.volume_liters.toFixed(2));
      const ratio = (waterHeightCm - p0.height_cm) / span;
      return Number((p0.volume_liters + ratio * (p1.volume_liters - p0.volume_liters)).toFixed(2));
    }
  }
  return Number(pts[pts.length - 1].volume_liters.toFixed(2));
}

export function evaluateLocalReading(
  rawDistanceCm: number | null,
  cfg: TankConfig,
  meta: {
    sensorValid?: boolean;
    sensorStatus?: string;
    connectionType?: string;
    wifiRssi?: number | null;
    uptimeSeconds?: number | null;
  } = {}
): SensorReading {
  const now = new Date().toISOString();
  const profile = SENSOR_PROFILES[cfg.sensor_type] || SENSOR_PROFILES["AJ-SR04M"];

  const invalidBase = (
    status: string,
    label: string,
    color: SensorReading["status_color"],
    reason: string,
    blindZoneWarn = false
  ): SensorReading => ({
    device_id: cfg.device_id,
    timestamp: now,
    sensor_type: cfg.sensor_type,
    distance_cm: null,
    raw_distance_cm: rawDistanceCm !== null && Number.isFinite(rawDistanceCm) ? rawDistanceCm : null,
    water_height_cm: null,
    water_percentage: null,
    water_volume_liters: null,
    remaining_capacity_liters: null,
    total_capacity_liters: cfg.total_capacity_liters,
    sensor_valid: false,
    sensor_status: status,
    error_reason: reason,
    status_label: label,
    status_color: color,
    blind_zone_warning: blindZoneWarn,
    possible_overflow: false,
    connection_type: meta.connectionType ?? "wifi",
    wifi_rssi: meta.wifiRssi ?? null,
    uptime_seconds: meta.uptimeSeconds ?? null,
    is_stale: false,
  });

  if (
    cfg.total_capacity_liters <= 0 ||
    !Number.isFinite(cfg.empty_distance_cm) ||
    !Number.isFinite(cfg.full_distance_cm) ||
    cfg.empty_distance_cm <= cfg.full_distance_cm
  ) {
    return invalidBase(
      "calibration_error",
      "Calibration Error",
      "red",
      "Invalid calibration: empty tank distance must exceed full tank distance."
    );
  }

  if (
    meta.sensorValid === false ||
    rawDistanceCm === null ||
    !Number.isFinite(rawDistanceCm) ||
    rawDistanceCm <= 0
  ) {
    const st = meta.sensorStatus && meta.sensorStatus !== "healthy" ? meta.sensorStatus : "timeout_no_echo";
    return invalidBase(
      st,
      "Sensor Fault",
      "slate",
      "Ultrasonic echo timeout or invalid measurement.",
      st === "blind_zone_violation"
    );
  }

  const effMin = Math.max(cfg.blind_zone_cm, cfg.min_measurable_cm, profile.rated_min_cm);
  if (rawDistanceCm < effMin) {
    return invalidBase(
      "blind_zone_violation",
      "Blind Zone",
      "orange",
      `Distance ${rawDistanceCm.toFixed(1)} cm falls inside ${cfg.sensor_type} blind zone (< ${effMin.toFixed(1)} cm).`,
      true
    );
  }

  const effMax = Math.min(cfg.max_measurable_cm, profile.rated_max_cm);
  if (rawDistanceCm > effMax) {
    return invalidBase(
      "out_of_range",
      "Out of Range",
      "red",
      `Abnormal reading ${rawDistanceCm.toFixed(1)} cm exceeds tank range (${effMax.toFixed(1)} cm).`
    );
  }

  const span = cfg.empty_distance_cm - cfg.full_distance_cm;
  const waterHeightCm = Number(clamp(cfg.empty_distance_cm - rawDistanceCm, 0, span).toFixed(2));

  let waterPercentage: number;
  let waterVolumeLiters: number;

  if (cfg.tank_shape === "custom" && cfg.custom_table.length >= 2) {
    waterVolumeLiters = Number(
      clamp(interpolateCustomVolume(waterHeightCm, cfg.custom_table), 0, cfg.total_capacity_liters).toFixed(2)
    );
    waterPercentage = Number(
      clamp((waterVolumeLiters / cfg.total_capacity_liters) * 100, 0, 100).toFixed(2)
    );
  } else {
    waterPercentage = Number(
      clamp(((cfg.empty_distance_cm - rawDistanceCm) / span) * 100, 0, 100).toFixed(2)
    );
    waterVolumeLiters = Number(((waterPercentage / 100) * cfg.total_capacity_liters).toFixed(2));
  }

  const remainingCapacityLiters = Number(
    Math.max(0, cfg.total_capacity_liters - waterVolumeLiters).toFixed(2)
  );
  const band = classifyWaterBand(waterPercentage);

  return {
    device_id: cfg.device_id,
    timestamp: now,
    sensor_type: cfg.sensor_type,
    distance_cm: Number(rawDistanceCm.toFixed(2)),
    raw_distance_cm: Number(rawDistanceCm.toFixed(2)),
    water_height_cm: waterHeightCm,
    water_percentage: waterPercentage,
    water_volume_liters: waterVolumeLiters,
    remaining_capacity_liters: remainingCapacityLiters,
    total_capacity_liters: cfg.total_capacity_liters,
    sensor_valid: true,
    sensor_status: "healthy",
    error_reason: null,
    status_label: band.label,
    status_color: band.color,
    blind_zone_warning: false,
    possible_overflow: rawDistanceCm < cfg.full_distance_cm,
    connection_type: meta.connectionType ?? "wifi",
    wifi_rssi: meta.wifiRssi ?? null,
    uptime_seconds: meta.uptimeSeconds ?? null,
    is_stale: false,
  };
}

export function formatRelativeTime(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return "Never";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "Unknown";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 3) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function rssiToQuality(rssi: number | null | undefined): { label: string; bars: number } {
  if (rssi === null || rssi === undefined) return { label: "N/A", bars: 0 };
  if (rssi >= -55) return { label: "Excellent", bars: 4 };
  if (rssi >= -68) return { label: "Good", bars: 3 };
  if (rssi >= -80) return { label: "Fair", bars: 2 };
  return { label: "Weak", bars: 1 };
}
