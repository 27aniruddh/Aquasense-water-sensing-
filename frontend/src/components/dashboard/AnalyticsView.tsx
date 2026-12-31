import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Brush,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download, FileSpreadsheet, Info, Trash2 } from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import type { AnalyticsSummary, SensorReading } from "../../types/aquasense";
import { api } from "../../utils/api";
import { exportAnalyticsPdfReport } from "../../utils/exportPdf";

const RANGE_OPTIONS = [
  { id: "live", label: "Live" },
  { id: "10m", label: "Last 10m" },
  { id: "1h", label: "Last 1h" },
  { id: "24h", label: "Last 24h" },
  { id: "7d", label: "Last 7d" },
  { id: "30d", label: "Last 30d" },
  { id: "custom", label: "Custom" },
] as const;

export const AnalyticsView: React.FC = () => {
  const { activeDeviceId, tankConfig, pushToast } = useAquaSense();
  const [range, setRange] = useState<string>("24h");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [historyRows, setHistoryRows] = useState<SensorReading[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const startIso = range === "custom" && customStart ? new Date(customStart).toISOString() : undefined;
      const endIso = range === "custom" && customEnd ? new Date(customEnd).toISOString() : undefined;
      const [a, h] = await Promise.all([
        api.getAnalytics(activeDeviceId, range, startIso, endIso),
        api.getReadingHistory(activeDeviceId, range, startIso, endIso, 1000),
      ]);
      setSummary(a);
      setHistoryRows(h);
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [activeDeviceId, range, customStart, customEnd]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const chartData = useMemo(
    () =>
      (summary?.series || []).map((pt) => ({
        time: new Date(pt.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        fullTime: new Date(pt.timestamp).toLocaleString(),
        percentage: pt.water_percentage,
        volume: pt.water_volume_liters,
        distance: pt.distance_cm,
      })),
    [summary]
  );

  const handleClearHistory = async () => {
    if (!window.confirm(`Permanently clear all stored sensor history for ${activeDeviceId}?`)) {
      return;
    }
    const res = await api.clearHistory(activeDeviceId);
    pushToast({
      title: "History Cleared",
      message: `Removed ${res.deleted_rows} stored sensor records.`,
      severity: "info",
    });
    await loadAnalytics();
  };

  const handleExportPdf = () => {
    if (!tankConfig || !summary) return;
    exportAnalyticsPdfReport(tankConfig, summary, historyRows);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Analytics & Usage Insights
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Interactive water level history, estimated consumption, fill/drain speeds, and reports
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={api.getCsvExportUrl(activeDeviceId, range)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-500" />
            Export CSV
          </a>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
          >
            <Download className="h-3.5 w-3.5 text-sky-500" />
            Export PDF
          </button>
          <button
            type="button"
            onClick={() => void handleClearHistory()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear History
          </button>
        </div>
      </div>

      {/* Time Filter Bar */}
      <div className="glass-card flex flex-wrap items-center gap-2 p-3">
        {RANGE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setRange(opt.id)}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              range === opt.id
                ? "bg-sky-600 text-white"
                : "text-slate-600 hover:bg-sky-50 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            {opt.label}
          </button>
        ))}

        {range === "custom" && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <input
              type="datetime-local"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="datetime-local"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
        )}
      </div>

      {/* Uncertainty Disclosure Banner */}
      {summary && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900 dark:border-sky-500/20 dark:bg-sky-950/30 dark:text-sky-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
          <div>
            <strong>Measurement Disclosure:</strong> {summary.uncertainty_note} Reliable interval coverage:{" "}
            <strong>{summary.reliable_coverage_pct}%</strong>.
          </div>
        </div>
      )}

      {/* Summary KPI Grid */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        <div className="glass-card p-4">
          <p className="text-xs text-slate-500">Average Level</p>
          <p className="mt-1 font-display text-xl font-bold">
            {summary?.avg_percentage !== null && summary?.avg_percentage !== undefined
              ? `${summary.avg_percentage}%`
              : "—"}
          </p>
        </div>
        <div className="glass-card p-4">
          <p className="text-xs text-slate-500">Min / Max Level</p>
          <p className="mt-1 font-display text-xl font-bold">
            {summary?.min_percentage !== null && summary?.min_percentage !== undefined
              ? `${summary.min_percentage}% / ${summary.max_percentage}%`
              : "—"}
          </p>
        </div>
        <div className="glass-card p-4">
          <p className="text-xs text-slate-500">Est. Water Consumption</p>
          <p className="mt-1 font-display text-xl font-bold text-amber-600 dark:text-amber-400">
            {summary ? `${summary.estimated_consumption_liters} L` : "—"}
          </p>
        </div>
        <div className="glass-card p-4">
          <p className="text-xs text-slate-500">Est. Fill Speed</p>
          <p className="mt-1 font-display text-xl font-bold text-emerald-600 dark:text-emerald-400">
            {summary?.estimated_fill_rate_lph ? `${summary.estimated_fill_rate_lph} L/hr` : "Steady / N/A"}
          </p>
        </div>
        <div className="glass-card p-4">
          <p className="text-xs text-slate-500">Est. Drain Speed</p>
          <p className="mt-1 font-display text-xl font-bold text-sky-600 dark:text-sky-400">
            {summary?.estimated_drain_rate_lph ? `${summary.estimated_drain_rate_lph} L/hr` : "Steady / N/A"}
          </p>
        </div>
      </div>

      {/* Charts */}
      {loading ? (
        <div className="glass-card h-72 animate-pulse p-6" />
      ) : chartData.length === 0 ? (
        <div className="glass-card p-12 text-center text-sm text-slate-500">
          No telemetry readings recorded in this time window yet. Connect your ESP32 to begin plotting trends.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Water Level % Area Chart with Zoom/Pan Brush */}
          <div className="glass-card p-5 lg:col-span-2">
            <h2 className="mb-3 font-display text-base font-bold">Water Level (%) Over Time</h2>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <defs>
                    <linearGradient id="pctAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.45} />
                      <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                  <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
                  <Tooltip
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime || ""}
                    formatter={(v: number) => [`${v}%`, "Water Level"]}
                  />
                  <Area
                    type="monotone"
                    dataKey="percentage"
                    stroke="#0284c7"
                    strokeWidth={2.4}
                    fill="url(#pctAreaGrad)"
                    connectNulls={false}
                  />
                  <Brush dataKey="time" height={22} stroke="#0ea5e9" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Water Volume (Litres) */}
          <div className="glass-card p-5">
            <h2 className="mb-3 font-display text-base font-bold">Water Volume (Litres) vs Time</h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <defs>
                    <linearGradient id="volAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                  <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                  <YAxis unit=" L" tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: number) => [`${v} L`, "Volume"]} />
                  <Area
                    type="monotone"
                    dataKey="volume"
                    stroke="#06b6d4"
                    strokeWidth={2}
                    fill="url(#volAreaGrad)"
                    connectNulls={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Sensor Distance (cm) */}
          <div className="glass-card p-5">
            <h2 className="mb-3 font-display text-base font-bold">Sensor-to-Surface Distance (cm)</h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                  <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                  <YAxis unit=" cm" tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: number) => [`${v} cm`, "Distance"]} />
                  <Line
                    type="monotone"
                    dataKey="distance"
                    stroke="#10b981"
                    strokeWidth={2}
                    dot={false}
                    connectNulls={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Daily Water Usage Bar Chart */}
          {summary && summary.daily_usage.length > 0 && (
            <div className="glass-card p-5 lg:col-span-2">
              <h2 className="mb-3 font-display text-base font-bold">
                Daily Estimated Water Consumption & Refill (Litres)
              </h2>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.daily_usage}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis unit=" L" tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar
                      dataKey="estimated_consumption_liters"
                      name="Est. Consumption (L)"
                      fill="#f59e0b"
                      radius={[6, 6, 0, 0]}
                    />
                    <Bar
                      dataKey="estimated_refill_liters"
                      name="Est. Refill (L)"
                      fill="#0ea5e9"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
