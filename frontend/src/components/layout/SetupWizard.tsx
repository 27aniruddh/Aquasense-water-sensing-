import React, { useState } from "react";
import {
  Bluetooth,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Droplets,
  Wifi,
  X,
} from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import type { SensorType, TankShape } from "../../types/aquasense";
import { api } from "../../utils/api";
import { SENSOR_PROFILES, calculateGeometricCapacityLiters } from "../../utils/waterCalc";

interface SetupWizardProps {
  onClose: () => void;
}

const STEPS = [
  "Select Ultrasonic Sensor",
  "Choose Connectivity",
  "Connect ESP32",
  "Test Sensor Readings",
  "Enter Tank Dimensions",
  "Calibrate Empty & Full",
  "Start Live Monitoring",
];

export const SetupWizard: React.FC<SetupWizardProps> = ({ onClose }) => {
  const {
    activeDeviceId,
    tankConfig,
    latestReading,
    bleConnected,
    scanAndConnectBle,
    updateTankConfig,
    calibrateTank,
    updatePreferences,
    refreshAll,
    pushToast,
  } = useAquaSense();

  const [step, setStep] = useState(0);
  const [sensorType, setSensorType] = useState<SensorType>(tankConfig?.sensor_type || "AJ-SR04M");
  const [connMode, setConnMode] = useState<"wifi" | "ble">("wifi");
  const [ipAddress, setIpAddress] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);

  const [tankName, setTankName] = useState(tankConfig?.tank_name || "Main Overhead Tank");
  const [tankShape, setTankShape] = useState<TankShape>(tankConfig?.tank_shape || "cylindrical");
  const [heightCm, setHeightCm] = useState(tankConfig?.tank_height_cm || 100);
  const [diameterCm, setDiameterCm] = useState(tankConfig?.tank_diameter_cm || 112.84);
  const [widthCm, setWidthCm] = useState(tankConfig?.tank_width_cm || 100);
  const [lengthCm, setLengthCm] = useState(tankConfig?.tank_length_cm || 100);
  const [offsetCm, setOffsetCm] = useState(tankConfig?.sensor_offset_cm || 25);

  const finishWizard = async () => {
    const profile = SENSOR_PROFILES[sensorType];
    const cap =
      calculateGeometricCapacityLiters(tankShape, heightCm, widthCm, lengthCm, diameterCm) || 1000;
    await updateTankConfig({
      tank_name: tankName,
      tank_shape: tankShape,
      sensor_type: sensorType,
      tank_height_cm: heightCm,
      tank_diameter_cm: diameterCm,
      tank_width_cm: widthCm,
      tank_length_cm: lengthCm,
      sensor_offset_cm: offsetCm,
      total_capacity_liters: cap,
      blind_zone_cm: profile.default_blind_zone_cm,
      min_measurable_cm: profile.rated_min_cm,
      max_measurable_cm: Math.max(heightCm + offsetCm + 25, profile.rated_min_cm + 50),
      empty_distance_cm: heightCm + offsetCm,
      full_distance_cm: offsetCm,
    });
    await updatePreferences({ wizard_completed: true, preferred_connection_mode: connMode });
    await refreshAll();
    onClose();
  };

  const skipWizard = async () => {
    await updatePreferences({ wizard_completed: true }).catch(() => undefined);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="glass-card w-full max-w-2xl overflow-hidden bg-white dark:bg-navy-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-gradient-to-r from-sky-600 to-cyan-500 px-6 py-4 text-white dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Droplets className="h-5 w-5" />
            <div>
              <h2 className="font-display text-base font-bold">AquaSense Quick Setup Wizard</h2>
              <p className="text-[11px] text-sky-100">
                Step {step + 1} of {STEPS.length}: {STEPS[step]}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void skipWizard()}
            aria-label="Close setup wizard"
            className="rounded-lg p-1 hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800">
          <div
            className="h-full bg-sky-500 transition-all duration-300"
            style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
          />
        </div>

        {/* Step Body */}
        <div className="p-6 space-y-4 text-sm">
          {step === 0 && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Choose the ultrasonic sensor wired to your ESP32 (TRIG → GPIO 18, ECHO → GPIO 19 via voltage divider).
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {(["AJ-SR04M", "HC-SR04"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSensorType(m)}
                    className={`rounded-2xl border p-4 text-left ${
                      sensorType === m
                        ? "border-sky-500 bg-sky-500/10"
                        : "border-slate-200 dark:border-slate-700"
                    }`}
                  >
                    <p className="font-bold">{SENSOR_PROFILES[m].name}</p>
                    <p className="mt-1 text-xs text-slate-500">{SENSOR_PROFILES[m].notes}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setConnMode("wifi")}
                className={`rounded-2xl border p-4 text-left ${
                  connMode === "wifi" ? "border-sky-500 bg-sky-500/10" : "border-slate-200 dark:border-slate-700"
                }`}
              >
                <Wifi className="h-5 w-5 text-sky-500" />
                <p className="mt-2 font-bold">Wi-Fi (WebSocket / HTTP)</p>
                <p className="mt-1 text-xs text-slate-500">
                  Best for 24/7 continuous logging into SQLite on your home router.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setConnMode("ble")}
                className={`rounded-2xl border p-4 text-left ${
                  connMode === "ble" ? "border-cyan-500 bg-cyan-500/10" : "border-slate-200 dark:border-slate-700"
                }`}
              >
                <Bluetooth className="h-5 w-5 text-cyan-500" />
                <p className="mt-2 font-bold">Bluetooth Low Energy</p>
                <p className="mt-1 text-xs text-slate-500">
                  Connect directly from Chrome/Edge to AquaSense-ESP32 without router config.
                </p>
              </button>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3 text-xs">
              {connMode === "wifi" ? (
                <>
                  <p>
                    Generate a device auth token and enter your ESP32 IP (or use Hotspot{" "}
                    <code>AquaSense-Setup-XXXX</code> at <code>192.168.4.1</code>).
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      placeholder="ESP32 IP (e.g. 192.168.1.50)"
                      value={ipAddress}
                      onChange={(e) => setIpAddress(e.target.value)}
                      className="flex-1 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const t = await api.rotateToken(activeDeviceId);
                        setToken(t.token);
                      }}
                      className="rounded-xl bg-sky-600 px-3 py-2 font-semibold text-white"
                    >
                      Generate Token
                    </button>
                    {ipAddress && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await api.testConnection(activeDeviceId, ipAddress);
                          setProbeMsg(
                            res.reachable
                              ? `Connected! Latency ${res.latency_ms} ms`
                              : `Unreachable: ${res.error}`
                          );
                        }}
                        className="rounded-xl border border-sky-400 px-3 py-2 font-semibold text-sky-600"
                      >
                        Test IP
                      </button>
                    )}
                  </div>
                  {token && (
                    <div className="rounded-xl bg-emerald-500/10 p-3 font-mono font-bold text-emerald-700 dark:text-emerald-300">
                      Token: {token}
                    </div>
                  )}
                  {probeMsg && <p className="font-semibold text-sky-600">{probeMsg}</p>}
                </>
              ) : (
                <div className="space-y-3">
                  <p>Click below to open the browser Bluetooth chooser and select <strong>AquaSense-ESP32</strong>.</p>
                  <button
                    type="button"
                    onClick={() => void scanAndConnectBle()}
                    className="inline-flex items-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 font-semibold text-white"
                  >
                    <Bluetooth className="h-4 w-4" />
                    {bleConnected ? "BLE Connected!" : "Scan for AquaSense-ESP32"}
                  </button>
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="rounded-2xl border border-slate-200 p-4 text-xs dark:border-slate-700">
              <p className="font-bold">Live Sensor Check</p>
              {latestReading ? (
                <div className="mt-2 space-y-1">
                  <p>
                    Status:{" "}
                    <strong className={latestReading.sensor_valid ? "text-emerald-600" : "text-red-500"}>
                      {latestReading.sensor_status}
                    </strong>
                  </p>
                  <p>
                    Measured Distance:{" "}
                    <strong>
                      {latestReading.distance_cm !== null ? `${latestReading.distance_cm} cm` : "Invalid / Null"}
                    </strong>
                  </p>
                </div>
              ) : (
                <p className="mt-2 text-slate-500">
                  No live reading received yet. You can continue configuring tank geometry now or connect hardware anytime.
                </p>
              )}
            </div>
          )}

          {step === 4 && (
            <div className="grid gap-3 sm:grid-cols-2 text-xs">
              <div>
                <label className="font-semibold">Tank Name</label>
                <input
                  value={tankName}
                  onChange={(e) => setTankName(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold">Shape</label>
                <select
                  value={tankShape}
                  onChange={(e) => setTankShape(e.target.value as TankShape)}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="cylindrical">Cylindrical</option>
                  <option value="rectangular">Rectangular</option>
                  <option value="square">Square</option>
                </select>
              </div>
              <div>
                <label className="font-semibold">Tank Height (cm)</label>
                <input
                  type="number"
                  value={heightCm}
                  onChange={(e) => setHeightCm(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              {tankShape === "cylindrical" ? (
                <div>
                  <label className="font-semibold">Diameter (cm)</label>
                  <input
                    type="number"
                    value={diameterCm}
                    onChange={(e) => setDiameterCm(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label className="font-semibold">Width (cm)</label>
                    <input
                      type="number"
                      value={widthCm}
                      onChange={(e) => setWidthCm(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  {tankShape === "rectangular" && (
                    <div>
                      <label className="font-semibold">Length (cm)</label>
                      <input
                        type="number"
                        value={lengthCm}
                        onChange={(e) => setLengthCm(Number(e.target.value))}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  )}
                </>
              )}
              <div>
                <label className="font-semibold">Sensor Offset Above Full Water (cm)</label>
                <input
                  type="number"
                  value={offsetCm}
                  onChange={(e) => setOffsetCm(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-3 text-xs">
              <p>
                Default calibration uses Empty = <strong>{heightCm + offsetCm} cm</strong> and Full ={" "}
                <strong>{offsetCm} cm</strong>. You can also capture live readings directly:
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void calibrateTank("set_empty").catch((e) =>
                      pushToast({ title: "Calibration", message: e.message, severity: "warning" })
                    )
                  }
                  className="rounded-xl bg-slate-800 px-3 py-2 font-semibold text-white"
                >
                  Capture Current as Empty
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void calibrateTank("set_full").catch((e) =>
                      pushToast({ title: "Calibration", message: e.message, severity: "warning" })
                    )
                  }
                  className="rounded-xl bg-emerald-600 px-3 py-2 font-semibold text-white"
                >
                  Capture Current as Full
                </button>
              </div>
            </div>
          )}

          {step === 6 && (
            <div className="flex flex-col items-center py-4 text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-500" />
              <h3 className="mt-3 font-display text-lg font-bold">Ready for Live Monitoring!</h3>
              <p className="mt-1 text-xs text-slate-500 max-w-md">
                Your tank geometry, sensor blind zone protection ({SENSOR_PROFILES[sensorType].default_blind_zone_cm} cm),
                and alert rules are ready. You can also enable Demo Simulation anytime from the sidebar.
              </p>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between border-t border-slate-200/80 px-6 py-3.5 dark:border-slate-800">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-4 w-4" />
            Back
          </button>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void skipWizard()}
              className="rounded-xl px-3 py-1.5 text-xs font-medium text-slate-500 hover:underline"
            >
              Skip
            </button>
            {step < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void finishWizard()}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
              >
                Start Live Monitoring
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
