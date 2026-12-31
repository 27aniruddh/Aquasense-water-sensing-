import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Trash2,
  Zap,
} from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import type { CustomCalibrationPoint, SensorType, TankConfig, TankShape } from "../../types/aquasense";
import { api } from "../../utils/api";
import { SENSOR_PROFILES, calculateGeometricCapacityLiters } from "../../utils/waterCalc";

export const TankConfigView: React.FC = () => {
  const {
    tankConfig,
    latestReading,
    activeDeviceId,
    updateTankConfig,
    calibrateTank,
    pushToast,
  } = useAquaSense();

  const [form, setForm] = useState<TankConfig | null>(tankConfig);
  const [saving, setSaving] = useState(false);
  const [testingSensor, setTestingSensor] = useState(false);

  useEffect(() => {
    if (tankConfig) setForm(tankConfig);
  }, [tankConfig]);

  if (!form) return null;

  const profile = SENSOR_PROFILES[form.sensor_type];
  const recommendedMountBad = form.sensor_offset_cm < form.blind_zone_cm;

  const handleSensorTypeChange = (nextType: SensorType) => {
    const p = SENSOR_PROFILES[nextType];
    setForm((prev) =>
      prev
        ? {
            ...prev,
            sensor_type: nextType,
            blind_zone_cm: p.default_blind_zone_cm,
            min_measurable_cm: p.rated_min_cm,
            max_measurable_cm: Math.min(prev.max_measurable_cm, p.rated_max_cm),
          }
        : prev
    );
  };

  const handleAutoCalculateCapacity = () => {
    const cap = calculateGeometricCapacityLiters(
      form.tank_shape,
      form.tank_height_cm,
      form.tank_width_cm,
      form.tank_length_cm,
      form.tank_diameter_cm,
      form.custom_table
    );
    setForm((prev) => (prev ? { ...prev, total_capacity_liters: cap || prev.total_capacity_liters } : prev));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateTankConfig(form);
      pushToast({
        title: "Configuration Saved",
        message: "Tank dimensions, blind zone, and calibration synced to backend & ESP32.",
        severity: "success",
      });
    } catch (err) {
      pushToast({
        title: "Save Failed",
        message: err instanceof Error ? err.message : "Invalid configuration.",
        severity: "critical",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCalibrateAction = async (action: "set_empty" | "set_full" | "reset") => {
    try {
      const updated = await calibrateTank(action);
      setForm(updated);
      pushToast({
        title: "Calibration Updated",
        message: updated.calibration_note,
        severity: "success",
      });
    } catch (err) {
      pushToast({
        title: "Calibration Error",
        message: err instanceof Error ? err.message : "Unable to calibrate.",
        severity: "critical",
      });
    }
  };

  const handleTestSensor = async () => {
    setTestingSensor(true);
    try {
      const state = await api.getLatestReading(activeDeviceId);
      if (state.latest?.sensor_valid) {
        pushToast({
          title: "Sensor Healthy",
          message: `Measured ${state.latest.distance_cm} cm (${state.latest.water_percentage}% / ${state.latest.water_volume_liters} L).`,
          severity: "success",
        });
      } else if (state.latest) {
        pushToast({
          title: "Sensor Diagnostic Alert",
          message: state.latest.error_reason || state.latest.sensor_status,
          severity: "warning",
        });
      } else {
        pushToast({
          title: "No Sensor Readings Yet",
          message: "Connect your ESP32 via Wi-Fi or BLE to verify live echoes.",
          severity: "info",
        });
      }
    } finally {
      setTestingSensor(false);
    }
  };

  const addCustomPoint = () => {
    const next: CustomCalibrationPoint = {
      height_cm: form.custom_table.length === 0 ? 0 : form.tank_height_cm,
      volume_liters: form.custom_table.length === 0 ? 0 : form.total_capacity_liters,
    };
    setForm({ ...form, custom_table: [...form.custom_table, next] });
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Tank Configuration & Calibration
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Define physical tank geometry, ultrasonic sensor profile, blind zone, and calibration points
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-500 px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? "Saving..." : "Save Configuration"}
        </button>
      </div>

      {/* Sensor Model Profile Switcher */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Sliders className="h-4 w-4 text-sky-500" />
          <span>Ultrasonic Sensor Profile & Blind Zone Management</span>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {(["AJ-SR04M", "HC-SR04"] as const).map((model) => {
            const p = SENSOR_PROFILES[model];
            const selected = form.sensor_type === model;
            return (
              <button
                key={model}
                type="button"
                onClick={() => handleSensorTypeChange(model)}
                className={`rounded-2xl border p-4 text-left transition ${
                  selected
                    ? "border-sky-500 bg-sky-500/10 ring-2 ring-sky-500/20"
                    : "border-slate-200 hover:border-sky-300 dark:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-bold">{p.name}</span>
                  {selected && <CheckCircle2 className="h-4 w-4 text-sky-500" />}
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{p.notes}</p>
                <p className="mt-2 text-[11px] font-semibold text-sky-600 dark:text-sky-300">
                  Rated: {p.rated_min_cm} cm – {p.rated_max_cm} cm • Default Blind Zone: {p.default_blind_zone_cm} cm
                </p>
              </button>
            );
          })}
        </div>

        {recommendedMountBad && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span>
              <strong>Blind Zone Warning:</strong> Your sensor mounting offset ({form.sensor_offset_cm} cm) is below
              the {form.sensor_type} blind zone ({form.blind_zone_cm} cm). Mount the transducer at least{" "}
              <strong>25–30 cm</strong> above the maximum water level!
            </span>
          </div>
        )}
      </div>

      {/* Dimensions & Sensor Bounds */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="glass-card p-5 space-y-4">
          <h2 className="font-display text-base font-bold">Tank Geometry</h2>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Tank Name</label>
              <input
                required
                value={form.tank_name}
                onChange={(e) => setForm({ ...form, tank_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Tank Shape</label>
              <select
                value={form.tank_shape}
                onChange={(e) => setForm({ ...form, tank_shape: e.target.value as TankShape })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="cylindrical">Vertical Cylindrical</option>
                <option value="rectangular">Rectangular</option>
                <option value="square">Square</option>
                <option value="custom">Custom Calibration Table</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Tank Height (cm)
              </label>
              <input
                type="number"
                step="0.1"
                min="5"
                value={form.tank_height_cm}
                onChange={(e) => setForm({ ...form, tank_height_cm: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            {form.tank_shape === "cylindrical" && (
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Tank Diameter (cm)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="5"
                  value={form.tank_diameter_cm}
                  onChange={(e) => setForm({ ...form, tank_diameter_cm: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            )}

            {(form.tank_shape === "rectangular" || form.tank_shape === "square") && (
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Tank Width (cm)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="5"
                  value={form.tank_width_cm}
                  onChange={(e) => setForm({ ...form, tank_width_cm: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            )}

            {form.tank_shape === "rectangular" && (
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Tank Length (cm)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="5"
                  value={form.tank_length_cm}
                  onChange={(e) => setForm({ ...form, tank_length_cm: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Total Tank Capacity (Litres)
                </label>
                <button
                  type="button"
                  onClick={handleAutoCalculateCapacity}
                  className="text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                >
                  Auto-calculate from dimensions
                </button>
              </div>
              <input
                type="number"
                step="0.1"
                min="1"
                value={form.total_capacity_liters}
                onChange={(e) => setForm({ ...form, total_capacity_liters: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>

          {/* Custom Tank Volume Table */}
          {form.tank_shape === "custom" && (
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold">Custom Height → Volume Calibration Table</span>
                <button
                  type="button"
                  onClick={addCustomPoint}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2 py-1 text-[11px] font-semibold text-white"
                >
                  <Plus className="h-3 w-3" /> Add Row
                </button>
              </div>
              {form.custom_table.map((pt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="number"
                    placeholder="Height (cm)"
                    value={pt.height_cm}
                    onChange={(e) => {
                      const next = [...form.custom_table];
                      next[idx] = { ...pt, height_cm: Number(e.target.value) };
                      setForm({ ...form, custom_table: next });
                    }}
                    className="w-full rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    placeholder="Volume (L)"
                    value={pt.volume_liters}
                    onChange={(e) => {
                      const next = [...form.custom_table];
                      next[idx] = { ...pt, volume_liters: Number(e.target.value) };
                      setForm({ ...form, custom_table: next });
                    }}
                    className="w-full rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        custom_table: form.custom_table.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-red-500 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sensor Offsets, Bounds & Live Calibration */}
        <div className="glass-card p-5 space-y-4">
          <h2 className="font-display text-base font-bold">Sensor Mounting, Filtering & Calibration</h2>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Sensor Mounting Offset (cm)
              </label>
              <input
                type="number"
                step="0.1"
                value={form.sensor_offset_cm}
                onChange={(e) => setForm({ ...form, sensor_offset_cm: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Blind Zone (cm)
              </label>
              <input
                type="number"
                step="0.5"
                value={form.blind_zone_cm}
                onChange={(e) => setForm({ ...form, blind_zone_cm: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Empty Tank Distance (cm)
              </label>
              <input
                type="number"
                step="0.1"
                value={form.empty_distance_cm}
                onChange={(e) => setForm({ ...form, empty_distance_cm: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Full Tank Distance (cm)
              </label>
              <input
                type="number"
                step="0.1"
                value={form.full_distance_cm}
                onChange={(e) => setForm({ ...form, full_distance_cm: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Min Measurable Distance (cm)
              </label>
              <input
                type="number"
                step="0.5"
                min={profile.rated_min_cm}
                max={profile.rated_max_cm}
                value={form.min_measurable_cm}
                onChange={(e) => setForm({ ...form, min_measurable_cm: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Max Measurable Distance (cm)
              </label>
              <input
                type="number"
                step="1"
                min={profile.rated_min_cm}
                max={profile.rated_max_cm}
                value={form.max_measurable_cm}
                onChange={(e) => setForm({ ...form, max_measurable_cm: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Sampling Interval (ms)
              </label>
              <input
                type="number"
                step="500"
                min="500"
                value={form.sampling_interval_ms}
                onChange={(e) => setForm({ ...form, sampling_interval_ms: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Median Filter Window
              </label>
              <input
                type="number"
                min="1"
                max="15"
                value={form.median_window}
                onChange={(e) => setForm({ ...form, median_window: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={form.ema_enabled}
              onChange={(e) => setForm({ ...form, ema_enabled: e.target.checked })}
              className="rounded accent-sky-500"
            />
            Enable Exponential Smoothing (alpha = {form.ema_alpha})
          </label>

          {/* One-click Calibration Buttons */}
          <div className="rounded-xl border border-sky-200/70 bg-sky-50/50 p-3.5 dark:border-sky-500/20 dark:bg-sky-950/25 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold">Live Tank Calibration</span>
              <span className="text-slate-500">
                Live sensor:{" "}
                <strong>
                  {latestReading?.distance_cm !== null && latestReading?.distance_cm !== undefined
                    ? `${latestReading.distance_cm.toFixed(1)} cm`
                    : "No valid reading"}
                </strong>
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCalibrateAction("set_empty")}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 dark:bg-slate-700"
              >
                Set Current Reading as Empty
              </button>
              <button
                type="button"
                onClick={() => void handleCalibrateAction("set_full")}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Set Current Reading as Full
              </button>
              <button
                type="button"
                disabled={testingSensor}
                onClick={() => void handleTestSensor()}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-400 bg-white px-3 py-1.5 text-xs font-semibold text-sky-700 dark:bg-slate-900 dark:text-sky-300"
              >
                <Zap className="h-3.5 w-3.5" />
                Test Sensor
              </button>
              <button
                type="button"
                onClick={() => void handleCalibrateAction("reset")}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Calibration
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
};
