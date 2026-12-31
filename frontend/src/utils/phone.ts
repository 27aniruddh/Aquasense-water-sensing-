import type { SensorReading, TankConfig } from "../types/aquasense";

export function cachedTank(id: string): TankConfig | null {
  try {
    const cfg = JSON.parse(localStorage.getItem("tank:" + id) || "null");
    return cfg?.device_id === id ? cfg : null;
  } catch { return null; }
}

export function phoneHistory(id: string): SensorReading[] {
  try {
    const rows = JSON.parse(localStorage.getItem("ble:" + id) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}

export function savePhoneReading(row: SensorReading) {
  try {
    const rows = phoneHistory(row.device_id);
    rows.unshift(row);
    localStorage.setItem("ble:" + row.device_id, JSON.stringify(rows.slice(0, 500)));
  } catch { /* Live monitoring can continue when storage is unavailable. */ }
}
