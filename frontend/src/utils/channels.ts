import type { SensorReading, TankConfig } from "../types/aquasense";
import { evaluateLocalReading } from "./waterCalc";

export type Channels = Pick<SensorReading, "distance_1_cm" | "distance_2_cm" | "ph" | "ph_mv">;

export const DUAL_SENSOR_DIFFERENCE_THRESHOLD_CM = 15;

export function getDualSensorDifferenceCm(
  distance1?: number | null,
  distance2?: number | null
): number | null {
  if (
    distance1 == null ||
    distance2 == null ||
    !Number.isFinite(distance1) ||
    !Number.isFinite(distance2)
  ) {
    return null;
  }
  return Math.abs(distance1 - distance2);
}

export function phLabel(value?: number | null) {
  if (value == null || !Number.isFinite(value) || value < 0 || value > 14) return "Unavailable";
  return value < 7 ? "Acidic" : value > 7 ? "Alkaline" : "Neutral";
}

export function channelsOf(packet: Channels): Channels {
  const {distance_1_cm, distance_2_cm, ph, ph_mv} = packet;
  return {distance_1_cm, distance_2_cm, ph, ph_mv};
}

export function sensorReading(packet: Channels & Partial<SensorReading>, cfg: TankConfig, link: string) {
  const values = [packet.distance_1_cm, packet.distance_2_cm];
  let cm = packet.raw_distance_cm ?? packet.distance_cm ?? null;
  if (values.some(v => v != null)) {
    const usable = values.filter((v): v is number => v != null && evaluateLocalReading(v, cfg).sensor_valid);
    cm = usable.length ? usable.reduce((a,b) => a+b, 0) / usable.length : null;
  }
  return { ...evaluateLocalReading(cm, cfg, {
    sensorValid: packet.sensor_valid, sensorStatus: packet.sensor_status, connectionType: link,
    wifiRssi: packet.wifi_rssi, uptimeSeconds: packet.uptime_seconds
  }), ...channelsOf(packet) };
}
