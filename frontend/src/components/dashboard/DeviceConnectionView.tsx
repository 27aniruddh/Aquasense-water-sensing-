import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  Router,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import type { ProbeResult } from "../../types/aquasense";
import { api } from "../../utils/api";
import { checkWebBluetoothSupport } from "../../utils/bleClient";
import { formatRelativeTime } from "../../utils/waterCalc";

export const DeviceConnectionView: React.FC = () => {
  const {
    devices,
    activeDeviceId,
    setActiveDeviceId,
    activeDevice,
    wsConnected,
    directWsConnected,
    directWsUrl,
    directWsError,
    connectDirectEsp32Ws,
    disconnectDirectEsp32Ws,
    bleConnected,
    bleCanSendCommands,
    bleDeviceName,
    bleStats,
    scanAndConnectBle,
    reconnectBle,
    disconnectBle,
    sendBleCommand,
    refreshAll,
    pushToast,
  } = useAquaSense();

  const [ipInput, setIpInput] = useState(activeDevice?.ip_address || "");
  const [mdnsInput, setMdnsInput] = useState(activeDevice?.mdns_host || "aquasense.local");
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);

  // Manual new device registration form
  const [showRegister, setShowRegister] = useState(false);
  const [newDevId, setNewDevId] = useState("AQUASENSE_002");
  const [newDevName, setNewDevName] = useState("Secondary Tank ESP32");
  const [newDevIp, setNewDevIp] = useState("");

  // Optional BLE -> Wi-Fi provisioning helper
  const [bleWifiSsid, setBleWifiSsid] = useState("");
  const [bleWifiPass, setBleWifiPass] = useState("");
  const [bleBackendHost, setBleBackendHost] = useState(window.location.hostname || "192.168.1.100");
  const [bleBackendPort, setBleBackendPort] = useState("8000");

  const [bleBusy, setBleBusy] = useState(false);
  const [bleError, setBleError] = useState<string | null>(null);
  const bleCompat = checkWebBluetoothSupport();
  const isHttpsPage = typeof window !== "undefined" && window.location.protocol === "https:";

  useEffect(() => {
    if (activeDevice) {
      setIpInput(activeDevice.ip_address || "");
      setMdnsInput(activeDevice.mdns_host || "aquasense.local");
    }
  }, [activeDevice]);

  const handleSaveHost = async () => {
    await api.updateDevice(activeDeviceId, {
      ip_address: ipInput.trim() || null,
      mdns_host: mdnsInput.trim() || "aquasense.local",
    });
    await refreshAll();
    pushToast({ title: "Saved", message: "ESP32 network address updated.", severity: "success" });
  };

  const handleTestConnection = async () => {
    setProbing(true);
    setProbeResult(null);
    try {
      const target = ipInput.trim() || mdnsInput.trim();
      const res = await api.testConnection(activeDeviceId, target);
      setProbeResult(res);
      await refreshAll();
    } catch (err) {
      pushToast({
        title: "Connection Test Failed",
        message: err instanceof Error ? err.message : "Could not reach backend.",
        severity: "critical",
      });
    } finally {
      setProbing(false);
    }
  };

  const handleWifiConnect = async () => {
    const target = ipInput.trim() || mdnsInput.trim();
    await api.connectDevice(activeDeviceId, target, "wifi");
    await refreshAll();
    pushToast({
      title: "Wi-Fi Link Configured",
      message: `Synchronized settings for ${activeDeviceId}.`,
      severity: "success",
    });
  };

  const handleWifiDisconnect = async () => {
    disconnectDirectEsp32Ws();
    await api.disconnectDevice(activeDeviceId);
    await refreshAll();
    pushToast({ title: "Disconnected", message: `${activeDeviceId} marked disconnected.`, severity: "info" });
  };

  const handleRotateToken = async () => {
    const res = await api.rotateToken(activeDeviceId);
    setIssuedToken(res.token);
    await refreshAll();
    pushToast({
      title: "New Device Token Issued",
      message: "Copy this token into your ESP32 Setup Portal or Serial Monitor.",
      severity: "success",
    });
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.registerDevice({
        device_id: newDevId.trim(),
        name: newDevName.trim(),
        sensor_type: "AJ-SR04M",
        ip_address: newDevIp.trim() || undefined,
      });
      setIssuedToken(res.token);
      setActiveDeviceId(res.device.device_id);
      setShowRegister(false);
      await refreshAll();
      pushToast({
        title: "Device Registered",
        message: `${res.device.device_id} created. Save its generated auth token!`,
        severity: "success",
      });
    } catch (err) {
      pushToast({
        title: "Registration Failed",
        message: err instanceof Error ? err.message : "Unable to register device.",
        severity: "critical",
      });
    }
  };

  const handleBleScan = async () => {
    setBleBusy(true);
    setBleError(null);
    try {
      await scanAndConnectBle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bluetooth pairing cancelled or failed.";
      setBleError(msg);
    } finally {
      setBleBusy(false);
    }
  };

  const handleProvisionWifiViaBle = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await sendBleCommand({
        cmd: "set_wifi",
        ssid: bleWifiSsid.trim(),
        pass: bleWifiPass,
        backend_host: bleBackendHost.trim(),
        backend_port: Number(bleBackendPort) || 8000,
        token: issuedToken || undefined,
      });
      pushToast({
        title: "Provisioned via BLE",
        message: "Wi-Fi credentials & backend settings sent to ESP32 over Bluetooth.",
        severity: "success",
      });
    } catch (err) {
      pushToast({
        title: "BLE Provisioning Failed",
        message: err instanceof Error ? err.message : "Failed to send command.",
        severity: "critical",
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Connect Device
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Pair your ESP32 hardware via local Wi-Fi (WebSocket/HTTP) or Bluetooth Low Energy
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeDeviceId}
            onChange={(e) => setActiveDeviceId(e.target.value)}
            aria-label="Select ESP32 device"
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
          >
            {devices.map((d) => (
              <option key={d.device_id} value={d.device_id}>
                {d.name} ({d.device_id})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowRegister((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Register Device
          </button>
        </div>
      </div>

      {/* Manual Device Registration Panel */}
      {showRegister && (
        <form onSubmit={handleRegisterDevice} className="glass-card grid gap-3 p-5 sm:grid-cols-4">
          <div className="sm:col-span-4 text-sm font-bold">Register New ESP32 Hardware Unit</div>
          <input
            required
            placeholder="Device ID (e.g. AQUASENSE_002)"
            value={newDevId}
            onChange={(e) => setNewDevId(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
          <input
            required
            placeholder="Friendly Name"
            value={newDevName}
            onChange={(e) => setNewDevName(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
          <input
            placeholder="ESP32 IP (optional)"
            value={newDevIp}
            onChange={(e) => setNewDevIp(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
          <button
            type="submit"
            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Create & Issue Token
          </button>
        </form>
      )}

      {/* Device Auth Token Security Card */}
      <div className="glass-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold">Device Authentication Token</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Active token ends in <span className="font-mono font-bold">••••{activeDevice?.token_hint || "????"}</span>.
                Stored hashed (SHA-256) in SQLite.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleRotateToken()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-900/30 dark:text-sky-300"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Generate / Rotate Token
          </button>
        </div>

        {issuedToken && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/50 bg-emerald-500/10 p-3 text-xs">
            <div>
              <span className="font-bold text-emerald-700 dark:text-emerald-300">Copy Token Now (shown once): </span>
              <code className="font-mono font-bold text-slate-900 dark:text-white">{issuedToken}</code>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(issuedToken);
                pushToast({ title: "Copied", message: "Device token copied to clipboard.", severity: "info" });
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white"
            >
              <Copy className="h-3 w-3" />
              Copy
            </button>
          </div>
        )}
      </div>

      {/* Two Primary Connection Options */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* OPTION A: WI-FI CONNECTION */}
        <div className="glass-card space-y-4 p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
                <Wifi className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold">Option A — Wi-Fi Connection</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  ESP32 → FastAPI Backend → WebSocket → Dashboard (plus Direct LAN WS)
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                activeDevice?.status === "connected" || directWsConnected
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                  : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              {directWsConnected
                ? "Direct WS Live"
                : activeDevice?.status === "connected"
                ? "Relay Online"
                : "Offline"}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                ESP32 IP Address
              </label>
              <input
                value={ipInput}
                onChange={(e) => setIpInput(e.target.value)}
                placeholder="e.g. 192.168.1.50"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                mDNS Hostname
              </label>
              <input
                value={mdnsInput}
                onChange={(e) => setMdnsInput(e.target.value)}
                placeholder="aquasense.local"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleSaveHost()}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
            >
              Save IP / Host
            </button>
            <button
              type="button"
              disabled={probing}
              onClick={() => void handleTestConnection()}
              className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-500/30 dark:bg-sky-900/30 dark:text-sky-300"
            >
              {probing ? "Testing..." : "Test Connection"}
            </button>
            <button
              type="button"
              onClick={() => void handleWifiConnect()}
              className="rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700"
            >
              Connect (Relay)
            </button>
            <button
              type="button"
              onClick={() => void handleWifiDisconnect()}
              className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-500/30 dark:bg-red-900/20 dark:text-red-300"
            >
              Disconnect
            </button>
          </div>

          {/* Direct Local ESP32 WebSocket Option */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs dark:border-slate-700/70 dark:bg-slate-900/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold">Direct Local ESP32 WebSocket Mode (Port 81)</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Streams directly from ESP32 `ws://&lt;ip&gt;:81/ws` without cloud dependency.
                </p>
              </div>
              {directWsConnected ? (
                <button
                  type="button"
                  onClick={disconnectDirectEsp32Ws}
                  className="rounded-lg bg-red-600 px-2.5 py-1 font-semibold text-white"
                >
                  Close Direct WS
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => connectDirectEsp32Ws(ipInput || mdnsInput)}
                  className="rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-white dark:bg-sky-600"
                >
                  Open Direct WS
                </button>
              )}
            </div>
            {isHttpsPage && (
              <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                HTTPS page detected: browsers block insecure ws:// mixed content. Use FastAPI Relay or BLE.
              </p>
            )}
            {directWsUrl && directWsConnected && (
              <p className="mt-1.5 text-[11px] text-emerald-600 dark:text-emerald-300">
                Active direct stream: {directWsUrl}
              </p>
            )}
            {directWsError && (
              <p className="mt-1.5 text-[11px] text-red-600 dark:text-red-300">{directWsError}</p>
            )}
          </div>

          {/* Probe Diagnostics */}
          {probeResult && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                probeResult.reachable
                  ? "border-emerald-400/50 bg-emerald-500/10"
                  : "border-red-400/40 bg-red-500/10"
              }`}
            >
              <div className="flex items-center justify-between font-bold">
                <span>
                  {probeResult.reachable
                    ? `Reachable (${probeResult.host})`
                    : `Unreachable (${probeResult.host})`}
                </span>
                <span>
                  {probeResult.latency_ms !== null
                    ? `${probeResult.latency_ms} ms (${probeResult.quality})`
                    : probeResult.quality}
                </span>
              </div>
              {probeResult.error && <p className="mt-1 text-red-600 dark:text-red-300">{probeResult.error}</p>}
              {probeResult.troubleshooting.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-slate-600 dark:text-slate-300">
                  {probeResult.troubleshooting.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Connection Metadata & Hotspot AP Fallback Guide */}
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-xl bg-slate-100/70 p-2.5 dark:bg-slate-800/60">
              <p className="text-[10px] text-slate-400">Backend WS</p>
              <p className="font-semibold">{wsConnected ? "Live" : "Reconnecting"}</p>
            </div>
            <div className="rounded-xl bg-slate-100/70 p-2.5 dark:bg-slate-800/60">
              <p className="text-[10px] text-slate-400">Latency</p>
              <p className="font-semibold">
                {activeDevice?.latency_ms ? `${activeDevice.latency_ms} ms` : "—"}
              </p>
            </div>
            <div className="rounded-xl bg-slate-100/70 p-2.5 dark:bg-slate-800/60">
              <p className="text-[10px] text-slate-400">Last Seen</p>
              <p className="font-semibold">{formatRelativeTime(activeDevice?.last_seen)}</p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-sky-200/70 bg-sky-50/60 p-3 text-[11px] text-slate-600 dark:border-sky-500/20 dark:bg-sky-950/30 dark:text-slate-300">
            <Router className="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
            <div>
              <strong>No Router / First-Time Wi-Fi Setup?</strong> When unconfigured (or hold ESP32{" "}
              <code>BOOT</code> button for 3s), the ESP32 starts hotspot{" "}
              <code>AquaSense-Setup-XXXX</code>. Connect and open{" "}
              <code>http://192.168.4.1</code> to enter your Wi-Fi SSID, backend IP, and device token.
            </div>
          </div>
        </div>

        {/* OPTION B: BLUETOOTH LOW ENERGY */}
        <div className="glass-card space-y-4 p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-300">
                {bleConnected ? <BluetoothConnected className="h-5 w-5" /> : <Bluetooth className="h-5 w-5" />}
              </div>
              <div>
                <h2 className="font-display text-lg font-bold">Option B — Bluetooth Low Energy</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Direct Web Bluetooth GATT link to advertised device <code>AquaSense-ESP32</code>
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                bleConnected
                  ? "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300"
                  : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              {bleConnected ? "Connected" : "Idle"}
            </span>
          </div>

          {!bleCompat.supported ? (
            <div className="rounded-xl border border-amber-400/50 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
              <p className="font-bold flex items-center gap-1.5">
                <WifiOff className="h-4 w-4" />
                Web Bluetooth Unavailable in This Browser / Context
              </p>
              <p className="mt-1">{bleCompat.reason}</p>
              <p className="mt-2 font-semibold">
                Alternative: Use Option A (Wi-Fi) or open this dashboard in Google Chrome / Microsoft Edge on localhost or HTTPS.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={bleBusy}
                  onClick={() => void handleBleScan()}
                  aria-label="Open Bluetooth device picker"
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
                >
                  <Bluetooth className="h-4 w-4" />
                  {bleBusy ? "Opening Bluetooth Picker..." : "Choose ESP32"}
                </button>

                {!bleConnected && bleDeviceName && (
                  <button
                    type="button"
                    onClick={() => void reconnectBle()}
                    className="rounded-xl border border-cyan-400/50 bg-cyan-50 px-3 py-2 text-xs font-semibold text-cyan-700 dark:bg-cyan-900/20 dark:text-cyan-300"
                  >
                    Reconnect ({bleDeviceName})
                  </button>
                )}

                {bleConnected && (
                  <button
                    type="button"
                    onClick={() => void disconnectBle()}
                    className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-500/30 dark:bg-red-900/20 dark:text-red-300"
                  >
                    Disconnect BLE
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                This opens your phone&apos;s Bluetooth device picker. Select <strong>AquaSense-ESP32</strong> to connect.
                Use Chrome or Edge on Android over HTTPS.
              </p>

              {bleError && (
                <p className="rounded-xl border border-red-400/40 bg-red-500/10 p-2.5 text-xs text-red-600 dark:text-red-300">
                  {bleError}
                </p>
              )}

              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl bg-slate-100/70 p-2.5 dark:bg-slate-800/60">
                  <p className="text-[10px] text-slate-400">Paired Device</p>
                  <p className="truncate font-semibold">{bleDeviceName || "None selected"}</p>
                </div>
                <div className="rounded-xl bg-slate-100/70 p-2.5 dark:bg-slate-800/60">
                  <p className="text-[10px] text-slate-400">ATT Packets</p>
                  <p className="font-semibold">{bleStats.packets}</p>
                </div>
                <div className="rounded-xl bg-slate-100/70 p-2.5 dark:bg-slate-800/60">
                  <p className="text-[10px] text-slate-400">JSON Frames</p>
                  <p className="font-semibold">{bleStats.messages}</p>
                </div>
              </div>

              {/* Provision Wi-Fi credentials directly to ESP32 over BLE */}
              {bleConnected && !bleCanSendCommands ? (
                <p className="rounded-xl border border-cyan-500/30 p-3 text-sm">
                  Monitoring only. The ESP32 did not expose the Bluetooth command channel
                  needed to change Wi-Fi or tank settings.
                </p>
              ) : (
              <form
                onSubmit={handleProvisionWifiViaBle}
                className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-2.5 dark:border-slate-700/70 dark:bg-slate-900/60"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">Configure ESP32 Wi-Fi Over Bluetooth</span>
                  {bleConnected && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Ready
                    </span>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    required
                    placeholder="Wi-Fi SSID"
                    value={bleWifiSsid}
                    onChange={(e) => setBleWifiSsid(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="password"
                    placeholder="Wi-Fi Password"
                    value={bleWifiPass}
                    onChange={(e) => setBleWifiPass(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    placeholder="Backend Host IP"
                    value={bleBackendHost}
                    onChange={(e) => setBleBackendHost(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    placeholder="Backend Port"
                    value={bleBackendPort}
                    onChange={(e) => setBleBackendPort(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!bleConnected}
                  className="rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-700 disabled:opacity-40"
                >
                  Push Wi-Fi & Token to ESP32 via BLE
                </button>
              </form>
              )}
            </div>
          )}

          <div className="rounded-xl border border-slate-200/70 p-3 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <p className="font-semibold text-slate-700 dark:text-slate-200">BLE GATT Specification</p>
            <p className="mt-1 font-mono break-all">Service: 7a100001-9f4c-4c8a-b1a0-5b8e3e91a001</p>
            <p className="font-mono break-all">Telemetry Notify: 7a100002-9f4c-4c8a-b1a0-5b8e3e91a001</p>
            <p className="font-mono break-all">Command Write: 7a100003-9f4c-4c8a-b1a0-5b8e3e91a001</p>
          </div>
        </div>
      </div>
    </div>
  );
};
