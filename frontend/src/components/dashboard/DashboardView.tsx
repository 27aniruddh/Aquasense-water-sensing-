import { TankSensors } from "./TankSensors";
import React from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  Droplet,
  Gauge,
  Ruler,
  ShieldAlert,
  Sliders,
  Waves,
  Wifi,
} from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import { formatRelativeTime, rssiToQuality } from "../../utils/waterCalc";
import { AnimatedWaterTank } from "../tank/AnimatedWaterTank";
import { MetricCard } from "./MetricCard";

export const DashboardView: React.FC = () => {
  const {
    serial, backendOnline,
    tankConfig,
    displayReading,
    latestReading,
    isFrozenStale,
    activeDevice,
    bleConnected,
    directWsConnected,
    analyticsSummary,
    preferences,
    updatePreferences,
    reducedMotion,
    demo,
    setDemoSliderPct,
    setDemoMode,
    setDemoEnabled,
    triggerDemoTestAlert,
    setPage,
    alerts,
  } = useAquaSense();

  if (!tankConfig) return null;

  const liveUsb = latestReading?.connection_type === "serial" && !latestReading.is_stale &&
    Date.now() - Date.parse(latestReading.timestamp) < 30000;
  const r = displayReading;
  const pct = r?.water_percentage ?? null;
  const vol = r?.water_volume_liters ?? null;
  const rem = r?.remaining_capacity_liters ?? null;
  const height = r?.water_height_cm ?? null;
  const dist = r?.distance_cm ?? null;

  const rssiVal = latestReading?.wifi_rssi ?? activeDevice?.last_rssi;
  const wifiQuality = rssiToQuality(rssiVal);

  const espStatus = demo.enabled
    ? demo.mode === "disconnected"
      ? "Simulated Disconnect"
      : "Simulation Active"
    : latestReading?.connection_type === "serial" && (serial.busy || activeDevice?.status === "connected")
    ? "Connected (USB)"
    : bleConnected
    ? "Connected (BLE)"
    : directWsConnected
    ? "Connected (Direct WS)"
    : activeDevice?.status === "connected"
    ? "Connected (Wi-Fi)"
    : "Disconnected";

  const sensorHealth = latestReading
    ? latestReading.sensor_valid
      ? "Healthy"
      : latestReading.sensor_status.replace(/_/g, " ")
    : "Awaiting Sensor";

  const trendLabel = (() => {
    if (!analyticsSummary || analyticsSummary.trend_direction === "insufficient_data") {
      return { text: "Insufficient data", sub: "Needs steady readings", icon: <Activity className="h-4 w-4" /> };
    }
    if (analyticsSummary.trend_direction === "rising") {
      const eta = analyticsSummary.estimated_time_to_full_minutes
        ? `Full in ~${analyticsSummary.estimated_time_to_full_minutes} min`
        : `+${analyticsSummary.estimated_fill_rate_lph ?? 0} L/hr`;
      return { text: "Rising", sub: eta, icon: <ArrowUpRight className="h-4 w-4 text-emerald-500" /> };
    }
    if (analyticsSummary.trend_direction === "falling") {
      const eta = analyticsSummary.estimated_time_to_empty_minutes
        ? `Empty in ~${analyticsSummary.estimated_time_to_empty_minutes} min`
        : `-${analyticsSummary.estimated_drain_rate_lph ?? 0} L/hr`;
      return { text: "Falling", sub: eta, icon: <ArrowDownRight className="h-4 w-4 text-amber-500" /> };
    }
    return { text: "Steady", sub: "Level stable", icon: <ArrowRight className="h-4 w-4 text-sky-500" /> };
  })();

  const activeAlerts = alerts.filter((a) => !a.resolved_at);

  return (
    <div className="space-y-6">
      {!demo.enabled && <TankSensors reading={latestReading} config={tankConfig} />}
      {!demo.enabled && !liveUsb && <div className="flex flex-wrap items-center gap-3 text-sm">
        <button className="rounded-lg bg-sky-700 px-4 py-2 font-semibold text-white" onClick={() => setPage("device")}>
          {bleConnected ? "Bluetooth connected" : "Connect nearby ESP32"}
        </button>
        {!backendOnline && <span>Offline mode. Bluetooth history stays on this device.</span>}
      </div>}
      {("serial" in navigator && ((!demo.enabled && !liveUsb) || serial.busy)) && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button className="rounded-lg bg-cyan-700 px-4 py-2 font-semibold text-white" onClick={serial.toggle}>
            {serial.busy ? "Disconnect USB" : "Connect ESP32 via USB"}
          </button>
          <select aria-label="Serial baud rate" className="rounded p-2 dark:bg-slate-800"
            disabled={serial.busy} value={serial.baud} onChange={e => serial.setBaud(Number(e.target.value))}>
            {[115200, 9600, 57600, 38400, 19200].map(n => <option key={n} value={n}>{n} baud</option>)}
          </select>
          <span role="status">{serial.status || "Close Arduino Serial Monitor before connecting."}</span>
        </div>
      )}
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {tankConfig.tank_name}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Device <span className="font-mono font-medium">{tankConfig.device_id}</span> •{" "}
            {tankConfig.sensor_type} ({tankConfig.tank_shape})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void updatePreferences({ show_blind_zone: !preferences?.show_blind_zone })}
            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              preferences?.show_blind_zone
                ? "border-amber-400/50 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                : "border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            {preferences?.show_blind_zone ? "Hide Blind Zone" : "Show Blind Zone"}
          </button>
          <button
            type="button"
            onClick={() => setPage("live")}
            className="rounded-xl bg-gradient-to-r from-sky-500 to-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-95"
          >
            Live Fullscreen View
          </button>
        </div>
      </div>

      {/* Demo Controls Bar when Simulation Mode Enabled */}
      {demo.enabled && (
        <div className="glass-card border-amber-400/50 bg-amber-50/80 p-4 dark:bg-amber-950/30">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="inline-flex items-center rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-950">
                SIMULATION
              </span>
              <span className="ml-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                Interactive Test Controls (Does not touch hardware or SQLite history)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDemoEnabled(false)}
              className="rounded-lg border border-amber-500/40 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-500/15 dark:text-amber-200"
            >
              Exit Demo Mode
            </button>
          </div>

          <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <div className="lg:col-span-2">
              <label className="flex justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>Manual Water Level</span>
                <span className="font-bold">{demo.sliderPct.toFixed(0)}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={demo.sliderPct}
                onChange={(e) => setDemoSliderPct(Number(e.target.value))}
                className="mt-1.5 w-full accent-sky-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 lg:col-span-2">
              {(
                [
                  ["filling", "Simulate Filling"],
                  ["draining", "Simulate Draining"],
                  ["disconnected", "Disconnect ESP32"],
                  ["invalid_blind_zone", "Blind Zone Fault"],
                  ["invalid_604", "Abnormal 604 cm"],
                  ["invalid_timeout", "Echo Timeout"],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  onClick={() => setDemoMode(modeKey)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    demo.mode === modeKey
                      ? "bg-slate-900 text-white dark:bg-sky-500"
                      : "bg-white/80 text-slate-700 hover:bg-white dark:bg-slate-800 dark:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => void triggerDemoTestAlert()}
                className="rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700"
              >
                Test Alert
              </button>
            </div>
          </div>
        </div>
      )}



      {/* Active Alert Strip */}
      {activeAlerts.length > 0 && !demo.enabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-200">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-red-500" />
            <span>
              <strong>{activeAlerts[0].title}:</strong> {activeAlerts[0].message}
              {activeAlerts.length > 1 ? ` (+${activeAlerts.length - 1} more)` : ""}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setPage("alerts")}
            className="font-semibold underline hover:no-underline"
          >
            Manage Alerts
          </button>
        </div>
      )}

      {/* Main Split Grid: Hero Animated Tank + 12 Real-time Telemetry Cards */}
      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left: Hero Interactive Animated Water Tank */}
        <div className="glass-card flex flex-col items-center justify-center p-5 xl:col-span-5">
          <AnimatedWaterTank
            reading={displayReading}
            latestRawReading={latestReading}
            tankConfig={tankConfig}
            isFrozenStale={isFrozenStale}
            showBlindZone={Boolean(preferences?.show_blind_zone)}
            reducedMotion={reducedMotion}
            isSimulation={demo.enabled}
          />
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setPage("tank")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-1.5 font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-500/20 dark:bg-sky-900/30 dark:text-sky-300"
            >
              <Sliders className="h-3.5 w-3.5" />
              Calibrate Tank
            </button>
            <button
              type="button"
              onClick={() => setPage("device")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Wifi className="h-3.5 w-3.5" />
              Device Link
            </button>
          </div>
        </div>

        {/* Right: 12 Required Real-Time Metrics */}
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:col-span-7">
          <MetricCard
            label="Water Level"
            value={pct !== null ? `${pct.toFixed(1)}%` : "—"}
            sublabel={r ? `${r.status_label} range` : "No valid reading"}
            icon={<Gauge className="h-4 w-4" />}
            accent={
              r?.status_color === "red"
                ? "red"
                : r?.status_color === "orange"
                ? "amber"
                : r?.status_color === "green"
                ? "emerald"
                : r?.status_color === "cyan"
                ? "cyan"
                : "sky"
            }
          />

          <MetricCard
            label="Water Height"
            value={height !== null ? `${height.toFixed(1)} cm` : "—"}
            sublabel={`Max ${tankConfig.tank_height_cm} cm`}
            icon={<Waves className="h-4 w-4" />}
            accent="sky"
          />

          <MetricCard
            label="Sensor Distance"
            value={dist !== null ? `${dist.toFixed(1)} cm` : "—"}
            sublabel={`Blind zone < ${tankConfig.blind_zone_cm} cm`}
            icon={<Ruler className="h-4 w-4" />}
            accent="cyan"
          />

          <MetricCard
            label="Available Volume"
            value={vol !== null ? `${vol.toFixed(1)} L` : "—"}
            sublabel="Current usable water"
            icon={<Droplet className="h-4 w-4" />}
            accent="emerald"
          />

          <MetricCard
            label="Remaining Capacity"
            value={rem !== null ? `${rem.toFixed(1)} L` : "—"}
            sublabel="Empty headroom"
            icon={<Droplet className="h-4 w-4" />}
            accent="slate"
          />

          <MetricCard
            label="Total Tank Capacity"
            value={`${tankConfig.total_capacity_liters.toFixed(0)} L`}
            sublabel={`Full @ ${tankConfig.full_distance_cm} cm`}
            icon={<CheckCircle2 className="h-4 w-4" />}
            accent="sky"
          />

          <MetricCard
            label="Water Level Status"
            value={r ? r.status_label : "Unknown"}
            sublabel={r?.possible_overflow ? "Warning: Above full mark" : "Band classification"}
            icon={<Activity className="h-4 w-4" />}
            accent={r?.status_color === "red" ? "red" : r?.status_color === "orange" ? "amber" : "cyan"}
          />

          <MetricCard
            label="Sensor Health"
            value={sensorHealth}
            sublabel={tankConfig.sensor_type}
            icon={<ShieldAlert className="h-4 w-4" />}
            accent={latestReading?.sensor_valid === false ? "red" : "emerald"}
          />

          <MetricCard
            label="ESP32 Connection"
            value={espStatus}
            sublabel={activeDevice?.ip_address || activeDevice?.mdns_host || "No IP saved"}
            icon={<Cpu className="h-4 w-4" />}
            accent={espStatus.startsWith("Connected") ? "emerald" : "amber"}
          />

          <MetricCard
            label="Wi-Fi Signal Strength"
            value={rssiVal !== null && rssiVal !== undefined ? `${rssiVal} dBm` : "—"}
            sublabel={`Quality: ${wifiQuality.label}`}
            icon={<Wifi className="h-4 w-4" />}
            accent="sky"
          />

          <MetricCard
            label="Last Valid Reading"
            value={formatRelativeTime(displayReading?.timestamp)}
            sublabel={
              displayReading?.timestamp
                ? new Date(displayReading.timestamp).toLocaleTimeString()
                : "Waiting for telemetry"
            }
            icon={<Clock className="h-4 w-4" />}
            accent="slate"
          />

          <MetricCard
            label="Water Level Trend"
            value={trendLabel.text}
            sublabel={trendLabel.sub}
            icon={trendLabel.icon}
            accent="cyan"
          />
        </div>
      </div>
    </div>
  );
};
