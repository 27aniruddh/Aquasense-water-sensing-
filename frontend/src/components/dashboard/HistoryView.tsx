import { phoneHistory } from "../../utils/phone";
import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, FileSpreadsheet, Trash2, XCircle } from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import type { ConnectionHistoryEntry, SensorReading } from "../../types/aquasense";
import { api } from "../../utils/api";

export const HistoryView: React.FC = () => {
  const { activeDeviceId, pushToast, serial, demo } = useAquaSense();
  const [tab, setTab] = useState<"readings" | "connections">("readings");
  const [range, setRange] = useState("24h");
  const [onlyFaults, setOnlyFaults] = useState(false);
  const [readings, setReadings] = useState<SensorReading[]>([]);
  const [connections, setConnections] = useState<ConnectionHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [failed, setFailed] = useState(false);
  const request = React.useRef(0);
  const loadData = useCallback(async (silent = false) => {
    const id = ++request.current;
    if (!silent) setLoading(true);
    try {
      const [r, c] = await Promise.all([
        api.getReadingHistory(activeDeviceId, range, undefined, undefined, 500),
        api.getConnectionHistory(activeDeviceId, 100),
      ]);
      if (id !== request.current) return;
      setFailed(false);
      setReadings([...r].reverse());
      setConnections(c);
    } catch {
      if (id !== request.current) return;
      setFailed(true);
      const hours = range.endsWith("d") ? parseInt(range) * 24 : parseInt(range);
      const since = Date.now() - hours * 3600000;
      setReadings(phoneHistory(activeDeviceId).filter(r => Date.parse(r.timestamp) >= since));
      setConnections([]);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [activeDeviceId, range]);

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    const refresh = async (silent = false) => {
      await loadData(silent);
      if (!stopped) timer = window.setTimeout(() => void refresh(true), 1000);
    };
    void refresh();
    return () => { stopped = true; ++request.current; window.clearTimeout(timer); };
  }, [loadData]);

  const filteredReadings = onlyFaults ? readings.filter((r) => !r.sensor_valid) : readings;

  const handleClear = async () => {
    if (failed) {
      if (window.confirm("Delete Bluetooth history saved on this device?")) {
        localStorage.removeItem("ble:" + activeDeviceId);
        setReadings([]);
      }
      return;
    }
    if (!window.confirm("Delete all stored sensor readings for this device?")) return;
    const res = await api.clearHistory(activeDeviceId);
    pushToast({ title: "Cleared", message: `Deleted ${res.deleted_rows} records.`, severity: "info" });
    await loadData();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Telemetry & Connection History
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Persistent SQLite audit trail of ultrasonic measurements and ESP32 connectivity events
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
            onClick={() => void handleClear()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear Readings
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span role="status">{failed ? "Showing Bluetooth history saved on this device. Retrying server…" :
          !readings.length ? "Waiting for readings" :
          Date.now() - Date.parse(readings[0].timestamp) > 10000 ? "No recent data" :
          "Live · updating every second"}</span>
        {!demo.enabled && (serial.busy || !readings.length || Date.now() - Date.parse(readings[0].timestamp) > 10000) &&
          <button className="rounded-lg bg-cyan-700 px-3 py-2 text-white" onClick={serial.toggle}>
            {serial.busy ? "Disconnect USB" : "Connect USB"}
          </button>}
        <span>{serial.status}</span>
      </div>
      {/* Tabs & Filters */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab("readings")}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
              tab === "readings" ? "bg-sky-600 text-white" : "text-slate-600 dark:text-slate-300"
            }`}
          >
            Sensor Readings ({filteredReadings.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("connections")}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
              tab === "connections" ? "bg-sky-600 text-white" : "text-slate-600 dark:text-slate-300"
            }`}
          >
            Connection Log ({connections.length})
          </button>
        </div>

        {tab === "readings" && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={onlyFaults}
                onChange={(e) => setOnlyFaults(e.target.checked)}
                className="rounded accent-sky-500"
              />
              Faults Only
            </label>
            <select
              value={range}
              onChange={(e) => setRange(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="1h">Last 1 hour</option>
              <option value="24h">Last 24 hours</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="all">All Time</option>
            </select>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="glass-card overflow-hidden">
        {loading ? (
          <div className="h-48 animate-pulse p-6" />
        ) : tab === "readings" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Distance</th>
                  <th className="px-4 py-3">Water Height</th>
                  <th className="px-4 py-3">Level %</th>
                  <th className="px-4 py-3">Volume</th>
                  <th className="px-4 py-3">Link</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {filteredReadings.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      No matching sensor readings found.
                    </td>
                  </tr>
                ) : (
                  filteredReadings.map((r, i) => (
                    <tr key={r.id ?? i} className="hover:bg-sky-50/40 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {new Date(r.timestamp).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {(r.raw_distance_cm ?? r.distance_cm) != null ? `${(r.raw_distance_cm ?? r.distance_cm)!.toFixed(1)} cm` : "—"}
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {r.water_height_cm !== null ? `${r.water_height_cm.toFixed(1)} cm` : "—"}
                      </td>
                      <td className="px-4 py-2.5 font-semibold">
                        {r.water_percentage !== null ? `${r.water_percentage.toFixed(1)}%` : "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        {r.water_volume_liters !== null ? `${r.water_volume_liters.toFixed(1)} L` : "—"}
                      </td>
                      <td className="px-4 py-2.5 uppercase">{r.connection_type}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            r.sensor_valid
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-red-500/15 text-red-700 dark:text-red-300"
                          }`}
                        >
                          {r.sensor_valid ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <XCircle className="h-3 w-3" />
                          )}
                          {r.sensor_status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Transport</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">IP / Host</th>
                  <th className="px-4 py-3">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {connections.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                      No connection events recorded yet.
                    </td>
                  </tr>
                ) : (
                  connections.map((c) => (
                    <tr key={c.id} className="hover:bg-sky-50/40 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {new Date(c.timestamp).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 uppercase font-semibold">{c.connection_type}</td>
                      <td className="px-4 py-2.5 font-mono">{c.event}</td>
                      <td className="px-4 py-2.5 font-mono">{c.ip_address || "—"}</td>
                      <td className="px-4 py-2.5">{c.detail || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
