import React, { useState } from "react";
import { Database, FlaskConical, RefreshCw, Shield, Sparkles } from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import { api, getAdminToken, getApiBaseUrl } from "../../utils/api";

interface SettingsViewProps {
  onOpenWizard: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onOpenWizard }) => {
  const {
    preferences,
    updatePreferences,
    demo,
    setDemoEnabled,
    setDemoSliderPct,
    setDemoMode,
    triggerDemoTestAlert,
    pushToast,
    refreshAll,
  } = useAquaSense();

  const [apiBaseInput, setApiBaseInput] = useState(getApiBaseUrl());
  const [adminTokenInput, setAdminTokenInput] = useState(getAdminToken());
  const [retentionDays, setRetentionDays] = useState(preferences?.retention_days ?? 90);

  const saveConnectionOverrides = async () => {
    localStorage.setItem("aquasense_api_base", apiBaseInput.trim());
    localStorage.setItem("aquasense_admin_token", adminTokenInput.trim());
    await refreshAll();
    pushToast({
      title: "Backend Settings Updated",
      message: "API endpoint and optional admin token applied.",
      severity: "success",
    });
  };

  const handleRetentionCleanup = async () => {
    await updatePreferences({ retention_days: retentionDays });
    const res = await api.runRetentionCleanup();
    pushToast({
      title: "Retention Cleanup Complete",
      message: `Removed ${res.deleted_readings} readings older than ${res.retention_days} days.`,
      severity: "info",
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Settings & Demonstration Mode
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Customize theme, accessibility, data retention, security tokens, and isolated Demo Mode
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Appearance & Accessibility */}
        <div className="glass-card p-5 space-y-4">
          <div className="flex items-center gap-2 font-display text-base font-bold">
            <Sparkles className="h-4 w-4 text-sky-500" />
            <span>UI, Theme & Accessibility</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold">Theme Mode</label>
              <select
                value={preferences?.theme || "system"}
                onChange={(e) =>
                  void updatePreferences({ theme: e.target.value as "light" | "dark" | "system" })
                }
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="system">System Default</option>
                <option value="light">Clean White & Ocean Blue (Light)</option>
                <option value="dark">Deep Navy (Dark)</option>
              </select>
            </div>

            <div className="flex flex-col justify-end">
              <button
                type="button"
                onClick={onOpenWizard}
                className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-900/30 dark:text-sky-300"
              >
                Re-run 7-Step Setup Wizard
              </button>
            </div>
          </div>

          <label className="flex items-center justify-between rounded-xl border border-slate-200/80 p-3 text-xs dark:border-slate-800">
            <div>
              <p className="font-semibold">Reduced Motion Accessibility</p>
              <p className="text-[11px] text-slate-500">
                Disables continuous wave, bubble, and sonar animations
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(preferences?.reduced_motion)}
              onChange={(e) => void updatePreferences({ reduced_motion: e.target.checked })}
              className="h-4 w-4 accent-sky-500"
            />
          </label>

          <label className="flex items-center justify-between rounded-xl border border-slate-200/80 p-3 text-xs dark:border-slate-800">
            <div>
              <p className="font-semibold">Display Sensor Blind Zone on Tank</p>
              <p className="text-[11px] text-slate-500">
                Highlights the upper 20 cm (AJ-SR04M) or 2 cm (HC-SR04) deadband
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(preferences?.show_blind_zone)}
              onChange={(e) => void updatePreferences({ show_blind_zone: e.target.checked })}
              className="h-4 w-4 accent-sky-500"
            />
          </label>
        </div>

        {/* Isolated Demonstration Mode */}
        <div className="glass-card border-amber-400/40 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-display text-base font-bold">
              <FlaskConical className="h-4 w-4 text-amber-500" />
              <span>Demonstration Mode (SIMULATION)</span>
            </div>
            <button
              type="button"
              onClick={() => setDemoEnabled(!demo.enabled)}
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                demo.enabled
                  ? "bg-amber-500 text-slate-950"
                  : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
              }`}
            >
              {demo.enabled ? "SIMULATION ON" : "Enable Demo Mode"}
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Test animated water transitions, fault overlays, and alerts without physical ESP32 hardware.
            Simulated packets are never written to SQLite history and live mode never falls back to simulation.
          </p>

          <div className={`space-y-3 ${!demo.enabled ? "opacity-50 pointer-events-none" : ""}`}>
            <div>
              <label className="flex justify-between text-xs font-semibold">
                <span>Water Level Slider</span>
                <span>{demo.sliderPct.toFixed(0)}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={100}
                value={demo.sliderPct}
                onChange={(e) => setDemoSliderPct(Number(e.target.value))}
                className="mt-1 w-full accent-amber-500"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDemoMode("filling")}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Simulate Filling
              </button>
              <button
                type="button"
                onClick={() => setDemoMode("draining")}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Simulate Draining
              </button>
              <button
                type="button"
                onClick={() => setDemoMode("disconnected")}
                className="rounded-lg bg-slate-700 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Simulate Disconnect
              </button>
              <button
                type="button"
                onClick={() => setDemoMode("invalid_604")}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Simulate Invalid (604 cm)
              </button>
              <button
                type="button"
                onClick={() => void triggerDemoTestAlert()}
                className="rounded-lg border border-amber-500 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
              >
                Test Alert Notification
              </button>
            </div>
          </div>
        </div>

        {/* Data Retention */}
        <div className="glass-card p-5 space-y-4">
          <div className="flex items-center gap-2 font-display text-base font-bold">
            <Database className="h-4 w-4 text-cyan-500" />
            <span>SQLite Storage & Retention</span>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[160px]">
              <label className="text-xs font-semibold">Retain Sensor Readings (Days)</label>
              <input
                type="number"
                min="1"
                max="3650"
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleRetentionCleanup()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Save & Prune Older Records
            </button>
          </div>
        </div>

        {/* Backend API & Admin Security */}
        <div className="glass-card p-5 space-y-4">
          <div className="flex items-center gap-2 font-display text-base font-bold">
            <Shield className="h-4 w-4 text-emerald-500" />
            <span>Backend Server & Security</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold">FastAPI Base URL (blank = Vite proxy)</label>
              <input
                value={apiBaseInput}
                onChange={(e) => setApiBaseInput(e.target.value)}
                placeholder="http://localhost:8000"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="text-xs font-semibold">Optional Admin Token</label>
              <input
                type="password"
                value={adminTokenInput}
                onChange={(e) => setAdminTokenInput(e.target.value)}
                placeholder="Only if AQUASENSE_ADMIN_TOKEN is set"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => void saveConnectionOverrides()}
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-sky-600"
          >
            Apply Backend Connection Settings
          </button>
        </div>
      </div>
    </div>
  );
};
