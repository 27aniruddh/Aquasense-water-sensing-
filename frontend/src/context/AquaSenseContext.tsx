import { channelsOf, sensorReading } from "../utils/channels";
import { decodeTelemetry } from "../utils/distance";
import { useSerial } from "../utils/useSerial";
import { cachedTank, savePhoneReading } from "../utils/phone";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AlertItem,
  AnalyticsSummary,
  DeviceInfo,
  NavPage,
  NotificationItem,
  SensorReading,
  TankConfig,
  UserPreferences,
} from "../types/aquasense";
import { api, getWsBaseUrl } from "../utils/api";
import { AquaBleClient, type BleRawTelemetryPacket } from "../utils/bleClient";
import { playAlertChime } from "../utils/sound";
import { evaluateLocalReading } from "../utils/waterCalc";

export interface ToastMessage {
  id: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "critical" | "success";
}

interface DemoState {
  enabled: boolean;
  sliderPct: number;
  mode: "manual" | "filling" | "draining" | "disconnected" | "invalid_timeout" | "invalid_blind_zone" | "invalid_604";
  reading: SensorReading | null;
  lastValidReading: SensorReading | null;
}

interface AquaSenseContextValue {
  page: NavPage;
  setPage: (p: NavPage) => void;
  loading: boolean;
  backendOnline: boolean;
  wsConnected: boolean;
  serial: ReturnType<typeof useSerial>;
  directWsConnected: boolean;
  directWsUrl: string | null;
  directWsError: string | null;
  bleConnected: boolean;
  bleCanSendCommands: boolean;
  bleDeviceName: string | null;
  bleStats: { packets: number; messages: number };
  devices: DeviceInfo[];
  activeDeviceId: string;
  setActiveDeviceId: (id: string) => void;
  activeDevice: DeviceInfo | null;
  tankConfig: TankConfig | null;
  preferences: UserPreferences | null;
  latestReading: SensorReading | null;
  lastValidReading: SensorReading | null;
  displayReading: SensorReading | null;
  isFrozenStale: boolean;
  analyticsSummary: AnalyticsSummary | null;
  alerts: AlertItem[];
  notifications: NotificationItem[];
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  pushToast: (t: Omit<ToastMessage, "id">) => void;

  // Demo simulation (strictly isolated from live hardware & database)
  demo: DemoState;
  setDemoEnabled: (on: boolean) => void;
  setDemoSliderPct: (pct: number) => void;
  setDemoMode: (mode: DemoState["mode"]) => void;
  triggerDemoTestAlert: () => Promise<void>;

  // Actions
  refreshAll: () => Promise<void>;
  connectDirectEsp32Ws: (ipOrHost: string) => void;
  disconnectDirectEsp32Ws: () => void;
  scanAndConnectBle: () => Promise<void>;
  reconnectBle: () => Promise<void>;
  disconnectBle: () => Promise<void>;
  sendBleCommand: (cmd: Record<string, unknown>) => Promise<void>;
  toggleTheme: () => Promise<void>;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  updateTankConfig: (patch: Partial<TankConfig>) => Promise<TankConfig>;
  calibrateTank: (action: "set_empty" | "set_full" | "reset", distanceCm?: number) => Promise<TankConfig>;
  acknowledgeAlert: (id: number) => Promise<void>;
  acknowledgeAllAlerts: () => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  effectiveTheme: "light" | "dark";
  reducedMotion: boolean;
}

const DEFAULT_TANK: TankConfig = {
  device_id: "AQUASENSE_001",
  tank_name: "Main Overhead Tank",
  tank_shape: "cylindrical",
  sensor_type: "AJ-SR04M",
  tank_height_cm: 100,
  tank_width_cm: 100,
  tank_length_cm: 100,
  tank_diameter_cm: 112.84,
  total_capacity_liters: 1000,
  sensor_offset_cm: 25,
  min_measurable_cm: 20,
  max_measurable_cm: 150,
  blind_zone_cm: 20,
  sampling_interval_ms: 2000,
  median_window: 5,
  ema_enabled: true,
  ema_alpha: 0.35,
  custom_table: [],
  empty_distance_cm: 125,
  full_distance_cm: 25,
  calibration_valid: true,
  calibration_note: "Default configuration",
  last_calibrated_at: null,
  updated_at: new Date().toISOString(),
};

const AquaSenseContext = createContext<AquaSenseContextValue | null>(null);

export const AquaSenseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [page, setPage] = useState<NavPage>("dashboard");
  const [loading, setLoading] = useState(true);
  const [backendOnline, setBackendOnline] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [directWsConnected, setDirectWsConnected] = useState(false);
  const [directWsUrl, setDirectWsUrl] = useState<string | null>(null);
  const [directWsError, setDirectWsError] = useState<string | null>(null);

  const [bleConnected, setBleConnected] = useState(false);
  const [bleDeviceName, setBleDeviceName] = useState<string | null>(null);
  const [bleStats, setBleStats] = useState({ packets: 0, messages: 0 });

  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string>("AQUASENSE_001");
  const [tankConfig, setTankConfig] = useState<TankConfig | null>(() => cachedTank(activeDeviceId) ?? DEFAULT_TANK);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [latestReading, setLatestReading] = useState<SensorReading | null>(null);
  const [lastValidReading, setLastValidReading] = useState<SensorReading | null>(null);
  const [analyticsSummary, setAnalyticsSummary] = useState<AnalyticsSummary | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [tickNowMs, setTickNowMs] = useState(() => Date.now());

  // Demo state (completely isolated from real hardware and SQLite history)
  const [demo, setDemo] = useState<DemoState>({
    enabled: false,
    sliderPct: 62,
    mode: "manual",
    reading: null,
    lastValidReading: null,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const wsBackoffRef = useRef(1500);
  const directWsRef = useRef<WebSocket | null>(null);
  const bleClientRef = useRef<AquaBleClient | null>(null);
  const tankConfigRef = useRef<TankConfig>(DEFAULT_TANK);
  const prefsRef = useRef<UserPreferences | null>(null);
  const demoEnabledRef = useRef(false);

  useEffect(() => {
    if (!tankConfig) return;
    tankConfigRef.current = tankConfig;
    if (tankConfig !== DEFAULT_TANK) {
      try { localStorage.setItem("tank:" + tankConfig.device_id, JSON.stringify(tankConfig)); } catch {}
    }
  }, [tankConfig]);

  useEffect(() => {
    prefsRef.current = preferences;
  }, [preferences]);

  useEffect(() => {
    demoEnabledRef.current = demo.enabled;
  }, [demo.enabled]);

  // 1-second timer for relative timestamps and staleness evaluation
  useEffect(() => {
    const id = window.setInterval(() => setTickNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((t: Omit<ToastMessage, "id">) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [{ ...t, id }, ...prev].slice(0, 5));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, 6000);
  }, []);

  const maybeNotifyBrowserAndSound = useCallback(
    (title: string, message: string, severity: "info" | "warning" | "critical") => {
      const p = prefsRef.current;
      if (p?.muted_until && Date.parse(p.muted_until) > Date.now()) return;
      if (p?.sound_enabled !== false) {
        playAlertChime(severity);
      }
      if (
        p?.browser_notifications &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification(`AquaSense: ${title}`, { body: message, icon: "/icon.svg" });
        } catch {
          // ignore OS notification failure
        }
      }
    },
    []
  );

  // Theme & Reduced Motion application
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  const [osReducedMotion, setOsReducedMotion] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );

  useEffect(() => {
    const mqDark = window.matchMedia("(prefers-color-scheme: dark)");
    const mqMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onDark = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    const onMotion = (e: MediaQueryListEvent) => setOsReducedMotion(e.matches);
    mqDark.addEventListener("change", onDark);
    mqMotion.addEventListener("change", onMotion);
    return () => {
      mqDark.removeEventListener("change", onDark);
      mqMotion.removeEventListener("change", onMotion);
    };
  }, []);

  const effectiveTheme: "light" | "dark" = useMemo(() => {
    const prefTheme = preferences?.theme ?? "system";
    if (prefTheme === "system") return systemDark ? "dark" : "light";
    return prefTheme;
  }, [preferences?.theme, systemDark]);

  const reducedMotion = Boolean(preferences?.reduced_motion || osReducedMotion);

  useEffect(() => {
    const root = document.documentElement;
    if (effectiveTheme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.setAttribute("data-reduced-motion", reducedMotion ? "true" : "false");
  }, [effectiveTheme, reducedMotion]);

  const refreshAll = useCallback(async () => {
    try {
      const [devs, tank, latestState, prefs, alertList, notifList, analytics] = await Promise.all([
        api.listDevices(),
        api.getTankConfig(activeDeviceId),
        api.getLatestReading(activeDeviceId),
        api.getPreferences(),
        api.listAlerts(activeDeviceId),
        api.listNotifications(),
        api.getAnalytics(activeDeviceId, "1h"),
      ]);
      setBackendOnline(true);
      setDevices(devs);
      setTankConfig(tank);
      setLatestReading(latestState.latest);
      setLastValidReading(latestState.last_valid);
      setPreferences(prefs);
      setAlerts(alertList);
      setNotifications(notifList);
      setAnalyticsSummary(analytics);
    } catch {
      setBackendOnline(false);
    } finally {
      setLoading(false);
    }
  }, [activeDeviceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => setLoading(false), 4000);
    void refreshAll().finally(() => window.clearTimeout(timer));
    return () => window.clearTimeout(timer);
  }, [refreshAll]);

  // Backend WebSocket with automatic exponential backoff reconnect
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const connect = () => {
      if (cancelled) return;
      const wsBase = getWsBaseUrl();
      const adminToken = localStorage.getItem("aquasense_admin_token") || "";
      const url = adminToken
        ? `${wsBase}/ws/live?token=${encodeURIComponent(adminToken)}`
        : `${wsBase}/ws/live`;

      try {
        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) return;
          setWsConnected(true);
          setBackendOnline(true);
          wsBackoffRef.current = 1500;
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data) as { type: string; payload: unknown };
            if (msg.type === "snapshot") {
              const snap = msg.payload as {
                devices: DeviceInfo[];
                tank_config: TankConfig;
                latest_state: { latest: SensorReading | null; last_valid: SensorReading | null };
                preferences: UserPreferences;
                active_alerts: AlertItem[];
              };
              setDevices(snap.devices);
              setTankConfig(snap.tank_config);
              setLatestReading(snap.latest_state.latest);
              setLastValidReading(snap.latest_state.last_valid);
              setPreferences(snap.preferences);
              if (snap.active_alerts.length > 0) {
                setAlerts((prev) => {
                  const ids = new Set(snap.active_alerts.map((a) => a.id));
                  return [...snap.active_alerts, ...prev.filter((p) => !ids.has(p.id))];
                });
              }
            } else if (msg.type === "reading") {
              const r = msg.payload as SensorReading;
              if (r.device_id === activeDeviceId) {
                setAlerts(prev => prev.filter(a => a.device_id !== r.device_id || a.resolved_at ||
                  !(["esp32_disconnected", "stale_data"].includes(a.rule_key) ||
                    (r.sensor_valid && ["invalid_sensor_reading", "sensor_blind_zone", "sensor_disconnected", "calibration_required"].includes(a.rule_key)))));
                setLatestReading(r);
                if (r.sensor_valid) setLastValidReading(r);
                setDevices((prev) =>
                  prev.map((d) =>
                    d.device_id === r.device_id
                      ? {
                          ...d,
                          status: "connected",
                          last_seen: r.timestamp,
                          last_rssi: r.wifi_rssi,
                          uptime_seconds: r.uptime_seconds,
                          connection_type: r.connection_type,
                        }
                      : d
                  )
                );
              }
            } else if (msg.type === "tank_config") {
              const tc = msg.payload as TankConfig;
              if (tc.device_id === activeDeviceId) setTankConfig(tc);
            } else if (msg.type === "device_status") {
              const ds = msg.payload as { device_id: string; status?: string };
              if (ds.status) {
                setDevices((prev) =>
                  prev.map((d) => (d.device_id === ds.device_id ? { ...d, status: ds.status! } : d))
                );
              }
            } else if (msg.type === "alert") {
              const al = msg.payload as AlertItem;
              setAlerts((prev) => [al, ...prev.filter((x) => x.id !== al.id)]);
              if (!demoEnabledRef.current) {
                pushToast({
                  title: al.title,
                  message: al.message,
                  severity: al.severity,
                });
                maybeNotifyBrowserAndSound(al.title, al.message, al.severity);
              }
              void api.listNotifications().then(setNotifications).catch(() => undefined);
            } else if (msg.type === "notification") {
              const n = msg.payload as NotificationItem;
              setNotifications((prev) => [n, ...prev]);
              pushToast({ title: n.title, message: n.message, severity: n.severity });
              maybeNotifyBrowserAndSound(n.title, n.message, n.severity);
            }
          } catch {
            // ignore malformed ws frame
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (!cancelled) {
            const wait = wsBackoffRef.current;
            wsBackoffRef.current = Math.min(wait * 1.8, 20000);
            timer = window.setTimeout(connect, wait);
          }
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        setWsConnected(false);
      }
    };

    connect();
    const hb = window.setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "ping" }));
      }
    }, 15000);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      window.clearInterval(hb);
      wsRef.current?.close();
    };
  }, [activeDeviceId, maybeNotifyBrowserAndSound, pushToast]);

  // Periodic analytics refresh every 15s when backend online
  useEffect(() => {
    const id = window.setInterval(() => {
      if (backendOnline && !demo.enabled) {
        void api.getAnalytics(activeDeviceId, "1h").then(setAnalyticsSummary).catch(() => undefined);
        void api.listAlerts(activeDeviceId).then(setAlerts).catch(() => undefined);
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [activeDeviceId, backendOnline, demo.enabled]);

  // Direct local ESP32 WebSocket connection (for LAN http:// dashboards)
  const disconnectDirectEsp32Ws = useCallback(() => {
    directWsRef.current?.close();
    directWsRef.current = null;
    setDirectWsConnected(false);
    setDirectWsUrl(null);
  }, []);

  const connectDirectEsp32Ws = useCallback(
    (ipOrHost: string) => {
      const clean = ipOrHost.trim().replace(/^https?:\/\//i, "").replace(/^wss?:\/\//i, "").replace(/\/+$/, "");
      if (!clean) {
        setDirectWsError("Please enter an ESP32 IP address or mDNS hostname.");
        return;
      }
      if (window.location.protocol === "https:") {
        setDirectWsError(
          "Mixed-content restriction: Browser prevents insecure ws:// connections from an HTTPS origin. Use Backend Relay Mode or open AquaSense over local http://."
        );
        return;
      }
      disconnectDirectEsp32Ws();
      setDirectWsError(null);
      const url = `ws://${clean}:81/ws`;
      setDirectWsUrl(url);
      try {
        const ws = new WebSocket(url);
        directWsRef.current = ws;
        ws.onopen = () => {
          setDirectWsConnected(true);
          setDirectWsError(null);
          pushToast({
            title: "Direct ESP32 Connected",
            message: `Streaming directly from ${url}`,
            severity: "success",
          });
        };
        ws.onmessage = (ev) => {
          try {
            const raw = decodeTelemetry(ev.data);
            if (!raw) return;
            const evaluated = sensorReading(raw, tankConfigRef.current, "websocket");
            setLatestReading(evaluated);
            if (evaluated.sensor_valid) setLastValidReading(evaluated);
          } catch {
            // ignore non-telemetry message
          }
        };
        ws.onerror = () => {
          setDirectWsError(`Unable to connect directly to ${url}. Ensure ESP32 is on the same Wi-Fi LAN.`);
        };
        ws.onclose = () => {
          setDirectWsConnected(false);
        };
      } catch (err) {
        setDirectWsError(err instanceof Error ? err.message : "Failed to open WebSocket.");
      }
    },
    [disconnectDirectEsp32Ws, pushToast]
  );

  const serial = useSerial((packet) => {
    const cfg = tankConfigRef.current;
    const reading = sensorReading(packet, cfg, "serial");
    setLatestReading(reading);
    if (reading.sensor_valid) setLastValidReading(reading);
    void api.relaySerialReading({
      device_id: cfg.device_id, sensor_type: cfg.sensor_type, connection_type: "serial",
      ...channelsOf(packet), distance_cm: reading.raw_distance_cm, sensor_valid: packet.sensor_valid,
    }).catch(() => setBackendOnline(false));
  }, activeDeviceId);

  // Web Bluetooth Low Energy handler
  const handleBleTelemetry = useCallback(
    (pkt: BleRawTelemetryPacket) => {
      if (bleClientRef.current) {
        setBleStats({
          packets: bleClientRef.current.packetsReceived,
          messages: bleClientRef.current.messagesReassembled,
        });
      }
      const cfg = tankConfigRef.current;
      const evaluated = sensorReading(pkt, cfg, "ble");
      setLatestReading(evaluated);
      if (evaluated.sensor_valid) setLastValidReading(evaluated);
      setDevices((prev) =>
        prev.map((d) =>
          d.device_id === cfg.device_id
            ? {
                ...d,
                status: "connected",
                connection_type: "ble",
                last_seen: evaluated.timestamp,
                uptime_seconds: pkt.uptime_seconds,
              }
            : d
        )
      );

      savePhoneReading(evaluated);
      if (!navigator.onLine) return;
      // Bridge BLE reading to SQLite backend when backend is reachable
      void api
        .relayBleReading({
          ...channelsOf(pkt),
          device_id: cfg.device_id,
          sensor_type: pkt.sensor_type || cfg.sensor_type,
          distance_cm: pkt.distance_cm,
          raw_distance_cm: pkt.raw_distance_cm ?? pkt.distance_cm,
          sensor_valid: pkt.sensor_valid,
          sensor_status: pkt.sensor_status,
          connection_type: "ble",
          wifi_rssi: pkt.wifi_rssi,
          uptime_seconds: pkt.uptime_seconds,
        })
        .then(() => setBackendOnline(true))
        .catch(() => setBackendOnline(false));
    },
    []
  );

  const ensureBleClient = useCallback(() => {
    if (!bleClientRef.current) {
      bleClientRef.current = new AquaBleClient({
        onTelemetry: handleBleTelemetry,
        onDisconnect: () => {
          setBleConnected(false);
          pushToast({
            title: "Bluetooth Disconnected",
            message: "ESP32 BLE link dropped. You can reconnect manually.",
            severity: "warning",
          });
        },
      });
    }
    return bleClientRef.current;
  }, [handleBleTelemetry, pushToast]);

  const scanAndConnectBle = useCallback(async () => {
    const client = ensureBleClient();
    const res = await client.scanAndConnect();
    setBleConnected(true);
    setBleDeviceName(res.deviceName);
    pushToast({
      title: "Bluetooth Connected",
      message: `Receiving live ultrasonic notifications from ${res.deviceName}.`,
      severity: "success",
    });
    // Sync current tank configuration to ESP32 over BLE
    if (!client.canSendCommands) return;
    const cfg = tankConfigRef.current;
    await client.sendCommand({
      cmd: "config_sync",
      device_id: cfg.device_id,
      sensor_type: cfg.sensor_type,
      empty_distance_cm: cfg.empty_distance_cm,
      full_distance_cm: cfg.full_distance_cm,
      blind_zone_cm: cfg.blind_zone_cm,
      min_measurable_cm: cfg.min_measurable_cm,
      max_measurable_cm: cfg.max_measurable_cm,
      total_capacity_liters: cfg.total_capacity_liters,
      sampling_interval_ms: cfg.sampling_interval_ms,
      median_window: cfg.median_window,
    });
  }, [ensureBleClient, pushToast]);

  const reconnectBle = useCallback(async () => {
    const client = ensureBleClient();
    const res = await client.reconnect();
    setBleConnected(true);
    setBleDeviceName(res.deviceName);
    pushToast({
      title: "Bluetooth Reconnected",
      message: `Resumed notifications from ${res.deviceName}.`,
      severity: "success",
    });
  }, [ensureBleClient, pushToast]);

  const disconnectBle = useCallback(async () => {
    if (bleClientRef.current) {
      await bleClientRef.current.disconnect();
    }
    setBleConnected(false);
  }, []);

  const sendBleCommand = useCallback(async (cmd: Record<string, unknown>) => {
    if (!bleClientRef.current?.isConnected) {
      throw new Error("Connect to ESP32 over Bluetooth first.");
    }
    await bleClientRef.current.sendCommand(cmd);
  }, []);

  // Demo Simulation Engine (runs ONLY when demo.enabled === true; NEVER writes to real DB)
  const buildDemoReadingFromPct = useCallback((pct: number, cfg: TankConfig): SensorReading => {
    const span = cfg.empty_distance_cm - cfg.full_distance_cm;
    const simulatedDist = Number((cfg.empty_distance_cm - (pct / 100) * span).toFixed(2));
    return evaluateLocalReading(simulatedDist, cfg, {
      sensorValid: true,
      sensorStatus: "healthy",
      connectionType: "simulation",
      wifiRssi: -51,
      uptimeSeconds: 3600,
    });
  }, []);

  useEffect(() => {
    if (!demo.enabled) return;
    const cfg = tankConfigRef.current;

    const applyTick = () => {
      setDemo((prev) => {
        if (!prev.enabled) return prev;
        let nextPct = prev.sliderPct;
        if (prev.mode === "filling") nextPct = Math.min(100, Number((prev.sliderPct + 2.5).toFixed(1)));
        if (prev.mode === "draining") nextPct = Math.max(0, Number((prev.sliderPct - 2.5).toFixed(1)));

        if (prev.mode === "disconnected") {
          return {
            ...prev,
            reading: prev.lastValidReading ? { ...prev.lastValidReading, is_stale: true } : null,
          };
        }
        if (prev.mode === "invalid_timeout") {
          return {
            ...prev,
            reading: evaluateLocalReading(null, cfg, {
              sensorValid: false,
              sensorStatus: "timeout_no_echo",
              connectionType: "simulation",
            }),
          };
        }
        if (prev.mode === "invalid_blind_zone") {
          return {
            ...prev,
            reading: evaluateLocalReading(Math.max(5, cfg.blind_zone_cm - 6), cfg, {
              sensorValid: true,
              sensorStatus: "healthy",
              connectionType: "simulation",
            }),
          };
        }
        if (prev.mode === "invalid_604") {
          return {
            ...prev,
            reading: evaluateLocalReading(604.0, cfg, {
              sensorValid: true,
              sensorStatus: "healthy",
              connectionType: "simulation",
            }),
          };
        }

        const r = buildDemoReadingFromPct(nextPct, cfg);
        return {
          ...prev,
          sliderPct: nextPct,
          reading: r,
          lastValidReading: r.sensor_valid ? r : prev.lastValidReading,
        };
      });
    };

    applyTick();
    const id = window.setInterval(applyTick, 1100);
    return () => window.clearInterval(id);
  }, [demo.enabled, demo.mode, buildDemoReadingFromPct]);

  const setDemoEnabled = useCallback(
    (on: boolean) => {
      const cfg = tankConfigRef.current;
      if (on) {
        const r = buildDemoReadingFromPct(62, cfg);
        setDemo({
          enabled: true,
          sliderPct: 62,
          mode: "manual",
          reading: r,
          lastValidReading: r,
        });
      } else {
        setDemo({
          enabled: false,
          sliderPct: 62,
          mode: "manual",
          reading: null,
          lastValidReading: null,
        });
      }
    },
    [buildDemoReadingFromPct]
  );

  const setDemoSliderPct = useCallback(
    (pct: number) => {
      const cfg = tankConfigRef.current;
      const r = buildDemoReadingFromPct(pct, cfg);
      setDemo((prev) => ({
        ...prev,
        mode: "manual",
        sliderPct: pct,
        reading: r,
        lastValidReading: r,
      }));
    },
    [buildDemoReadingFromPct]
  );

  const setDemoMode = useCallback((mode: DemoState["mode"]) => {
    setDemo((prev) => ({ ...prev, mode }));
  }, []);

  const triggerDemoTestAlert = useCallback(async () => {
    if (backendOnline) {
      await api.triggerTestNotification(activeDeviceId);
    } else {
      pushToast({
        title: "Test Alert Notification",
        message: "Simulated alert chime & toast verified.",
        severity: "info",
      });
      maybeNotifyBrowserAndSound("Test Alert Notification", "Simulated alert verified.", "info");
    }
  }, [activeDeviceId, backendOnline, maybeNotifyBrowserAndSound, pushToast]);

  const updatePreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    const updated = await api.updatePreferences(patch);
    setPreferences(updated);
  }, []);

  const toggleTheme = useCallback(async () => {
    const nextTheme = effectiveTheme === "dark" ? "light" : "dark";
    if (backendOnline) {
      await updatePreferences({ theme: nextTheme });
    } else {
      setPreferences((prev) => (prev ? { ...prev, theme: nextTheme } : null));
    }
  }, [backendOnline, effectiveTheme, updatePreferences]);

  const updateTankConfig = useCallback(
    async (patch: Partial<TankConfig>) => {
      const merged = { ...(tankConfigRef.current || DEFAULT_TANK), ...patch };
      const updated = await api.updateTankConfig(activeDeviceId, merged);
      setTankConfig(updated);
      if (bleClientRef.current?.canSendCommands) {
        await bleClientRef.current.sendCommand({
          cmd: "config_sync",
          device_id: updated.device_id,
          sensor_type: updated.sensor_type,
          empty_distance_cm: updated.empty_distance_cm,
          full_distance_cm: updated.full_distance_cm,
          blind_zone_cm: updated.blind_zone_cm,
          min_measurable_cm: updated.min_measurable_cm,
          max_measurable_cm: updated.max_measurable_cm,
          total_capacity_liters: updated.total_capacity_liters,
          sampling_interval_ms: updated.sampling_interval_ms,
          median_window: updated.median_window,
        });
      }
      return updated;
    },
    [activeDeviceId]
  );

  const calibrateTank = useCallback(
    async (action: "set_empty" | "set_full" | "reset", distanceCm?: number) => {
      const updated = await api.calibrateTank(activeDeviceId, action, distanceCm);
      setTankConfig(updated);
      return updated;
    },
    [activeDeviceId]
  );

  const acknowledgeAlert = useCallback(async (id: number) => {
    const updated = await api.acknowledgeAlert(id);
    setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)));
  }, []);

  const acknowledgeAllAlerts = useCallback(async () => {
    await api.acknowledgeAllAlerts(activeDeviceId);
    setAlerts((prev) => prev.map((a) => ({ ...a, acknowledged: true })));
  }, [activeDeviceId]);

  const markAllNotificationsRead = useCallback(async () => {
    await api.markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
  }, []);

  const activeDevice = useMemo(
    () => devices.find((d) => d.device_id === activeDeviceId) || devices[0] || null,
    [devices, activeDeviceId]
  );

  // Determine live display reading and whether visualization must freeze & dim
  const { displayReading, isFrozenStale } = useMemo(() => {
    if (demo.enabled) {
      const frozen =
        demo.mode === "disconnected" ||
        (demo.reading !== null && !demo.reading.sensor_valid);
      return {
        displayReading: demo.reading?.sensor_valid ? demo.reading : demo.lastValidReading,
        isFrozenStale: frozen,
      };
    }

    const hwConnected =
      (serial.busy && latestReading?.connection_type === "serial") ||
      bleConnected ||
      directWsConnected ||
      activeDevice?.status === "connected";

    const latestAgeSec = latestReading
      ? (tickNowMs - Date.parse(latestReading.timestamp)) / 1000
      : Infinity;
    const staleByTime = latestAgeSec > 30;
    const faultActive = latestReading !== null && !latestReading.sensor_valid;
    const frozen = !hwConnected || staleByTime || faultActive || Boolean(latestReading?.is_stale);

    return {
      displayReading: latestReading?.sensor_valid ? latestReading : lastValidReading,
      isFrozenStale: frozen,
    };
  }, [
    demo.enabled,
    demo.mode,
    demo.reading,
    demo.lastValidReading,
    serial.busy,
    bleConnected,
    directWsConnected,
    activeDevice?.status,
    latestReading,
    lastValidReading,
    tickNowMs,
  ]);

  const value: AquaSenseContextValue = {
    serial,
    page,
    setPage,
    loading,
    backendOnline,
    wsConnected,
    directWsConnected,
    directWsUrl,
    directWsError,
    bleConnected,
    bleCanSendCommands: bleConnected && !!bleClientRef.current?.canSendCommands,
    bleDeviceName,
    bleStats,
    devices,
    activeDeviceId,
    setActiveDeviceId,
    activeDevice,
    tankConfig,
    preferences,
    latestReading: demo.enabled ? demo.reading : latestReading,
    lastValidReading: demo.enabled ? demo.lastValidReading : lastValidReading,
    displayReading,
    isFrozenStale,
    analyticsSummary,
    alerts,
    notifications,
    toasts,
    dismissToast,
    pushToast,
    demo,
    setDemoEnabled,
    setDemoSliderPct,
    setDemoMode,
    triggerDemoTestAlert,
    refreshAll,
    connectDirectEsp32Ws,
    disconnectDirectEsp32Ws,
    scanAndConnectBle,
    reconnectBle,
    disconnectBle,
    sendBleCommand,
    toggleTheme,
    updatePreferences,
    updateTankConfig,
    calibrateTank,
    acknowledgeAlert,
    acknowledgeAllAlerts,
    markAllNotificationsRead,
    effectiveTheme,
    reducedMotion,
  };

  return <AquaSenseContext.Provider value={value}>{children}</AquaSenseContext.Provider>;
};

export function useAquaSense(): AquaSenseContextValue {
  const ctx = useContext(AquaSenseContext);
  if (!ctx) throw new Error("useAquaSense must be used inside AquaSenseProvider");
  return ctx;
}
