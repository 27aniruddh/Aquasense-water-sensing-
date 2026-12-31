import type {
  AlertItem,
  AnalyticsSummary,
  ConnectionHistoryEntry,
  DeviceInfo,
  NotificationItem,
  ProbeResult,
  SensorReading,
  TankConfig,
  UserPreferences,
} from "../types/aquasense";

const ENV_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || "";

export function getApiBaseUrl(): string {
  const saved = localStorage.getItem("aquasense_api_base");
  if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
  if (ENV_API_BASE) return ENV_API_BASE.replace(/\/+$/, "");
  // Empty string uses Vite proxy (/api -> backend) in dev or same-origin in production
  return "";
}

export function getWsBaseUrl(): string {
  const savedApi = getApiBaseUrl();
  if (savedApi) {
    return savedApi.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
  }
  const envWs = (import.meta.env.VITE_WS_BASE_URL as string | undefined)?.trim();
  if (envWs) return envWs.replace(/\/+$/, "");
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}`;
}

export function getAdminToken(): string {
  return localStorage.getItem("aquasense_admin_token") || "";
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = getApiBaseUrl();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body && typeof init.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  const adminToken = getAdminToken();
  if (adminToken) {
    headers.set("X-Admin-Token", adminToken);
  }

  const resp = await fetch(`${base}${path}`, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(10000) });
  if (!resp.ok) {
    let detail = `Request failed (${resp.status})`;
    try {
      const errBody = await resp.json();
      if (typeof errBody.detail === "string") detail = errBody.detail;
    } catch {
      // keep default detail
    }
    throw new Error(detail);
  }
  return (await resp.json()) as T;
}

export const api = {
  health: () => apiFetch<{ status: string; readings_stored: number; devices_registered: number }>("/api/health"),

  listDevices: () => apiFetch<DeviceInfo[]>("/api/devices"),
  registerDevice: (body: {
    device_id: string;
    name: string;
    sensor_type: string;
    ip_address?: string;
    mdns_host?: string;
    ble_name?: string;
  }) => apiFetch<{ device: DeviceInfo; token: string }>("/api/devices", { method: "POST", body: JSON.stringify(body) }),
  updateDevice: (deviceId: string, body: Partial<DeviceInfo>) =>
    apiFetch<DeviceInfo>(`/api/devices/${encodeURIComponent(deviceId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  rotateToken: (deviceId: string) =>
    apiFetch<{ device_id: string; token: string; token_hint: string; created_at: string }>(
      `/api/devices/${encodeURIComponent(deviceId)}/token`,
      { method: "POST" }
    ),
  testConnection: (deviceId: string, targetHost?: string) =>
    apiFetch<ProbeResult>(`/api/devices/${encodeURIComponent(deviceId)}/test-connection`, {
      method: "POST",
      body: JSON.stringify({ target_host: targetHost || null }),
    }),
  connectDevice: (deviceId: string, ipAddress?: string, connectionType = "wifi") =>
    apiFetch<{ ok: boolean; pushed_over_ws: boolean }>(
      `/api/devices/${encodeURIComponent(deviceId)}/connect`,
      { method: "POST", body: JSON.stringify({ ip_address: ipAddress || null, connection_type: connectionType }) }
    ),
  disconnectDevice: (deviceId: string) =>
    apiFetch<{ ok: boolean }>(`/api/devices/${encodeURIComponent(deviceId)}/disconnect`, { method: "POST" }),
  pushConfigToEsp32: (deviceId: string) =>
    apiFetch<{ synced_over_ws: boolean; synced_over_http: boolean }>(
      `/api/devices/${encodeURIComponent(deviceId)}/push-config`,
      { method: "POST" }
    ),
  getConnectionHistory: (deviceId: string, limit = 50) =>
    apiFetch<ConnectionHistoryEntry[]>(`/api/devices/${encodeURIComponent(deviceId)}/connection-history?limit=${limit}`),

  getTankConfig: (deviceId: string) =>
    apiFetch<TankConfig>(`/api/tank/${encodeURIComponent(deviceId)}`),
  updateTankConfig: (deviceId: string, body: Partial<TankConfig>) =>
    apiFetch<TankConfig>(`/api/tank/${encodeURIComponent(deviceId)}`, {
      method: "PUT",
      body: JSON.stringify({ ...body, device_id: deviceId }),
    }),
  calibrateTank: (deviceId: string, action: "set_empty" | "set_full" | "reset", distanceCm?: number) =>
    apiFetch<TankConfig>(`/api/tank/${encodeURIComponent(deviceId)}/calibrate`, {
      method: "POST",
      body: JSON.stringify({ device_id: deviceId, action, distance_cm: distanceCm ?? null }),
    }),
  previewCapacity: (params: Record<string, string | number>) => {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    return apiFetch<{ capacity_liters: number }>(`/api/tank/AQUASENSE_001/calculate-capacity?${qs.toString()}`);
  },

  getLatestReading: (deviceId: string) =>
    apiFetch<{
      device_status: string;
      last_seen: string | null;
      latest: SensorReading | null;
      last_valid: SensorReading | null;
    }>(`/api/readings/latest/${encodeURIComponent(deviceId)}`),
  relaySerialReading: (reading: Partial<SensorReading>) =>
    apiFetch("/api/readings/serial-bridge", { method: "POST", body: JSON.stringify(reading) }),

  relayBleReading: (reading: Partial<SensorReading>) =>
    apiFetch<{ reading: SensorReading }>("/api/readings/ble-bridge", {
      method: "POST",
      body: JSON.stringify({ ...reading, connection_type: "ble" }),
    }),
  getReadingHistory: (deviceId: string, range = "24h", start?: string, end?: string, limit = 500) => {
    const qs = new URLSearchParams({ range, limit: String(limit) });
    if (start) qs.set("start", start);
    if (end) qs.set("end", end);
    return apiFetch<SensorReading[]>(`/api/readings/history/${encodeURIComponent(deviceId)}?${qs.toString()}`);
  },
  getAnalytics: (deviceId: string, range = "24h", start?: string, end?: string) => {
    const qs = new URLSearchParams({ range });
    if (start) qs.set("start", start);
    if (end) qs.set("end", end);
    return apiFetch<AnalyticsSummary>(`/api/readings/analytics/${encodeURIComponent(deviceId)}?${qs.toString()}`);
  },
  clearHistory: (deviceId: string) =>
    apiFetch<{ deleted_rows: number }>(`/api/readings/history/${encodeURIComponent(deviceId)}?confirm=true`, {
      method: "DELETE",
    }),
  getCsvExportUrl: (deviceId: string, range = "30d", start?: string, end?: string) => {
    const qs = new URLSearchParams({ range });
    if (start) qs.set("start", start);
    if (end) qs.set("end", end);
    return `${getApiBaseUrl()}/api/readings/export/csv/${encodeURIComponent(deviceId)}?${qs.toString()}`;
  },

  listAlerts: (deviceId: string, activeOnly = false) =>
    apiFetch<AlertItem[]>(`/api/alerts/${encodeURIComponent(deviceId)}?active_only=${activeOnly}`),
  acknowledgeAlert: (alertId: number) =>
    apiFetch<AlertItem>(`/api/alerts/${alertId}/acknowledge`, { method: "POST" }),
  acknowledgeAllAlerts: (deviceId: string) =>
    apiFetch<{ acknowledged_count: number }>(`/api/alerts/acknowledge-all/${encodeURIComponent(deviceId)}`, {
      method: "POST",
    }),
  listNotifications: () => apiFetch<NotificationItem[]>("/api/alerts/notifications/list"),
  markAllNotificationsRead: () =>
    apiFetch<{ ok: boolean }>("/api/alerts/notifications/read-all", { method: "POST" }),
  triggerTestNotification: (deviceId: string) =>
    apiFetch<NotificationItem>(`/api/alerts/test/${encodeURIComponent(deviceId)}`, { method: "POST" }),

  getPreferences: () => apiFetch<UserPreferences>("/api/preferences"),
  updatePreferences: (body: Partial<UserPreferences>) =>
    apiFetch<UserPreferences>("/api/preferences", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  runRetentionCleanup: () =>
    apiFetch<{ deleted_readings: number; retention_days: number }>("/api/preferences/retention/cleanup", {
      method: "POST",
    }),
};
