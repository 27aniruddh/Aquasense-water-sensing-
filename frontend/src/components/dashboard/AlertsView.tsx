import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Save,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import type { AlertThresholds } from "../../types/aquasense";
import { api } from "../../utils/api";

export const AlertsView: React.FC = () => {
  const {
    alerts,
    activeDeviceId,
    preferences,
    updatePreferences,
    acknowledgeAlert,
    acknowledgeAllAlerts,
    pushToast,
  } = useAquaSense();

  const [thresholds, setThresholds] = useState<AlertThresholds>(
    preferences?.alert_thresholds || {
      critical_low_pct: 10,
      low_pct: 25,
      high_pct: 90,
      full_pct: 98,
      rapid_loss_pct_per_min: 8,
      hysteresis_pct: 3,
      cooldown_seconds: 300,
    }
  );

  useEffect(() => {
    if (preferences?.alert_thresholds) setThresholds(preferences.alert_thresholds);
  }, [preferences]);

  const isMuted = Boolean(
    preferences?.muted_until && Date.parse(preferences.muted_until) > Date.now()
  );

  const handleSaveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    await updatePreferences({ alert_thresholds: thresholds });
    pushToast({
      title: "Thresholds Updated",
      message: "Alert thresholds, hysteresis, and cooldown saved.",
      severity: "success",
    });
  };

  const handleToggleBrowserNotifications = async () => {
    if (!preferences?.browser_notifications && typeof Notification !== "undefined") {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        pushToast({
          title: "Permission Denied",
          message: "Enable browser notifications in site settings to receive desktop popups.",
          severity: "warning",
        });
        return;
      }
    }
    await updatePreferences({ browser_notifications: !preferences?.browser_notifications });
  };

  const handleMuteMinutes = async (minutes: number | null) => {
    const muted_until =
      minutes === null ? null : new Date(Date.now() + minutes * 60_000).toISOString();
    await updatePreferences({ muted_until });
    pushToast({
      title: minutes ? "Notifications Muted" : "Notifications Unmuted",
      message: minutes ? `Muted for ${minutes} minutes.` : "Alert notifications restored.",
      severity: "info",
    });
  };

  const activeAlerts = alerts.filter((a) => !a.resolved_at);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Smart Alert System
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Configurable water thresholds, hysteresis anti-flap protection, sound & browser alerts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void api.triggerTestNotification(activeDeviceId)}
            className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-900/30 dark:text-sky-300"
          >
            Test Notification
          </button>

          <button
            type="button"
            onClick={() => void acknowledgeAllAlerts()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Acknowledge All
          </button>
        </div>
      </div>

      {/* Quick Sound / Browser / Mute Bar */}
      <div className="glass-card flex flex-wrap items-center gap-3 p-4 text-xs">
        <button
          type="button"
          onClick={() => void updatePreferences({ sound_enabled: !preferences?.sound_enabled })}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 font-semibold ${
            preferences?.sound_enabled
              ? "border-emerald-400/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-slate-200 dark:border-slate-700"
          }`}
        >
          {preferences?.sound_enabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          Sound Alerts: {preferences?.sound_enabled ? "ON" : "OFF"}
        </button>

        <button
          type="button"
          onClick={() => void handleToggleBrowserNotifications()}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 font-semibold ${
            preferences?.browser_notifications
              ? "border-sky-400/50 bg-sky-500/10 text-sky-700 dark:text-sky-300"
              : "border-slate-200 dark:border-slate-700"
          }`}
        >
          <Bell className="h-4 w-4" />
          Browser Notifications: {preferences?.browser_notifications ? "ON" : "OFF"}
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {isMuted ? (
            <button
              type="button"
              onClick={() => void handleMuteMinutes(null)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 font-semibold text-slate-950"
            >
              <BellOff className="h-4 w-4" />
              Unmute Notifications
            </button>
          ) : (
            <>
              <span className="text-slate-500">Mute:</span>
              <button
                type="button"
                onClick={() => void handleMuteMinutes(15)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-semibold hover:bg-slate-50 dark:border-slate-700"
              >
                15m
              </button>
              <button
                type="button"
                onClick={() => void handleMuteMinutes(60)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-semibold hover:bg-slate-50 dark:border-slate-700"
              >
                1h
              </button>
              <button
                type="button"
                onClick={() => void handleMuteMinutes(480)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-semibold hover:bg-slate-50 dark:border-slate-700"
              >
                8h
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Alert History & Active List */}
        <div className="glass-card p-5 lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold">
              Active & Historical Alerts ({activeAlerts.length} active)
            </h2>
          </div>

          <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-1">
            {alerts.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-400">
                No alerts triggered yet. All tank thresholds and sensor checks are nominal.
              </p>
            ) : (
              alerts.map((a) => (
                <div
                  key={a.id}
                  className={`rounded-xl border p-3.5 text-xs ${
                    a.resolved_at
                      ? "border-slate-200/70 bg-slate-50/50 opacity-75 dark:border-slate-800 dark:bg-slate-900/40"
                      : a.severity === "critical"
                      ? "border-red-400/50 bg-red-500/10"
                      : "border-amber-400/50 bg-amber-500/10"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold">
                      <AlertTriangle
                        className={`h-4 w-4 ${
                          a.severity === "critical"
                            ? "text-red-500"
                            : a.severity === "warning"
                            ? "text-amber-500"
                            : "text-sky-500"
                        }`}
                      />
                      <span>{a.title}</span>
                      {a.resolved_at && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                          Resolved
                        </span>
                      )}
                    </div>

                    {!a.acknowledged && (
                      <button
                        type="button"
                        onClick={() => void acknowledgeAlert(a.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-white/80 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Check className="h-3 w-3" />
                        Acknowledge
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-slate-600 dark:text-slate-300">{a.message}</p>
                  <p className="mt-1.5 text-[10px] text-slate-400">
                    Triggered: {new Date(a.triggered_at).toLocaleString()}
                    {a.acknowledged ? " • Acknowledged" : ""}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Adjustable Thresholds Form */}
        <form onSubmit={handleSaveThresholds} className="glass-card p-5 lg:col-span-5 space-y-4">
          <h2 className="font-display text-base font-bold">Alert Thresholds & Anti-Flap Rules</h2>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold">Critical Low (%)</label>
              <input
                type="number"
                min="1"
                max="50"
                value={thresholds.critical_low_pct}
                onChange={(e) => setThresholds({ ...thresholds, critical_low_pct: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold">Low Warning (%)</label>
              <input
                type="number"
                min="5"
                max="70"
                value={thresholds.low_pct}
                onChange={(e) => setThresholds({ ...thresholds, low_pct: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold">High Warning (%)</label>
              <input
                type="number"
                min="50"
                max="99"
                value={thresholds.high_pct}
                onChange={(e) => setThresholds({ ...thresholds, high_pct: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold">Tank Full (%)</label>
              <input
                type="number"
                min="80"
                max="100"
                value={thresholds.full_pct}
                onChange={(e) => setThresholds({ ...thresholds, full_pct: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold">Rapid Loss (%/min)</label>
              <input
                type="number"
                step="0.5"
                min="1"
                max="100"
                value={thresholds.rapid_loss_pct_per_min}
                onChange={(e) =>
                  setThresholds({ ...thresholds, rapid_loss_pct_per_min: Number(e.target.value) })
                }
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-semibold">Hysteresis (%)</label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="20"
                value={thresholds.hysteresis_pct}
                onChange={(e) => setThresholds({ ...thresholds, hysteresis_pct: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-semibold">Alert Cooldown (seconds)</label>
              <input
                type="number"
                min="10"
                max="86400"
                value={thresholds.cooldown_seconds}
                onChange={(e) => setThresholds({ ...thresholds, cooldown_seconds: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-sky-700"
          >
            <Save className="h-4 w-4" />
            Save Alert Rules
          </button>
        </form>
      </div>
    </div>
  );
};
