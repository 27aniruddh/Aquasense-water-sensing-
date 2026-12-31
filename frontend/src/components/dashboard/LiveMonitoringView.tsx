import React, { useEffect, useRef, useState } from "react";
import {
  Bluetooth,
  Clock,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Wifi,
} from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import { formatRelativeTime } from "../../utils/waterCalc";
import { AnimatedWaterTank } from "../tank/AnimatedWaterTank";
import { TankSensors } from "./TankSensors";

export const LiveMonitoringView: React.FC = () => {
  const {
    tankConfig,
    displayReading,
    latestReading,
    isFrozenStale,
    activeDevice,
    bleConnected,
    directWsConnected,
    preferences,
    reducedMotion,
    demo,
  } = useAquaSense();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [miniFloating, setMiniFloating] = useState(false);
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = async () => {
    if (!document.fullscreenElement && containerRef.current) {
      await containerRef.current.requestFullscreen();
    } else if (document.fullscreenElement) {
      await document.exitFullscreen();
    }
  };

  const openCompactPip = async () => {
    const docPip = (window as unknown as {
      documentPictureInPicture?: { requestWindow: (opts: { width: number; height: number }) => Promise<Window> };
    }).documentPictureInPicture;

    if (docPip) {
      try {
        const pipWin = await docPip.requestWindow({ width: 320, height: 220 });
        pipWin.document.body.innerHTML = `
          <div style="font-family:system-ui,sans-serif;background:#050d1a;color:#f8fafc;height:100vh;margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;">
            <div style="font-size:12px;color:#38bdf8;letter-spacing:0.12em;text-transform:uppercase;">AquaSense Live</div>
            <div style="font-size:44px;font-weight:700;margin:6px 0;">${
              displayReading?.water_percentage !== null && displayReading?.water_percentage !== undefined
                ? `${displayReading.water_percentage.toFixed(1)}%`
                : "—"
            }</div>
            <div style="font-size:14px;color:#bae6fd;">${
              displayReading?.water_volume_liters !== null && displayReading?.water_volume_liters !== undefined
                ? `${displayReading.water_volume_liters.toFixed(0)} L`
                : "No reading"
            }</div>
            <div style="font-size:12px;color:#bae6fd;margin-top:8px;text-align:center;">
              Sensor 1: ${displayReading?.distance_1_cm != null ? `${displayReading.distance_1_cm.toFixed(1)} cm` : "—"}
              · Sensor 2: ${displayReading?.distance_2_cm != null ? `${displayReading.distance_2_cm.toFixed(1)} cm` : "—"}
              · pH: ${displayReading?.ph != null ? displayReading.ph.toFixed(2) : "—"}
            </div>
          </div>
        `;
        return;
      } catch {
        // fallback to in-app floating PiP card
      }
    }
    setMiniFloating((v) => !v);
  };

  if (!tankConfig) return null;

  const connLabel = demo.enabled
    ? "SIMULATION"
    : bleConnected
    ? "BLE Connected"
    : directWsConnected
    ? "Direct Wi-Fi WS"
    : activeDevice?.status === "connected"
    ? "Wi-Fi Connected"
    : "Disconnected";

  return (
    <div
      ref={containerRef}
      className={`space-y-5 ${
        isFullscreen ? "min-h-screen bg-slate-950 p-6 text-white overflow-y-auto" : ""
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Live Monitoring Display</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Wall-mount & mobile-optimized real-time water level screen
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="glass-pill flex items-center gap-2 px-3 py-1.5 text-xs font-semibold">
            <Clock className="h-3.5 w-3.5 text-sky-500" />
            <span>{clock.toLocaleTimeString()}</span>
          </div>

          <button
            type="button"
            onClick={() => void openCompactPip()}
            className="glass-pill flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold hover:border-sky-400"
          >
            <PictureInPicture2 className="h-3.5 w-3.5 text-cyan-500" />
            Compact PiP
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="flex items-center gap-1.5 rounded-full bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
          </button>
        </div>
      </div>

      {!demo.enabled && <TankSensors reading={latestReading} config={tankConfig} />}

      <div className="grid gap-6 lg:grid-cols-12 items-center">
        <div className="glass-card p-6 lg:col-span-6 flex justify-center">
          <AnimatedWaterTank
            reading={displayReading}
            latestRawReading={latestReading}
            tankConfig={tankConfig}
            isFrozenStale={isFrozenStale}
            showBlindZone={Boolean(preferences?.show_blind_zone)}
            reducedMotion={reducedMotion}
            isSimulation={demo.enabled}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-6">
          <div className="glass-card p-6 sm:col-span-2 bg-gradient-to-br from-sky-500/10 to-cyan-500/10">
            <p className="text-xs uppercase tracking-widest text-slate-500 dark:text-slate-400">
              Current Water Level
            </p>
            <p className="mt-2 font-display text-6xl font-bold text-sky-600 dark:text-sky-400">
              {displayReading?.water_percentage !== null && displayReading?.water_percentage !== undefined
                ? `${displayReading.water_percentage.toFixed(1)}%`
                : "—"}
            </p>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              {displayReading?.status_label || "Waiting for readings"} • Updated{" "}
              {formatRelativeTime(displayReading?.timestamp)}
            </p>
          </div>

          <div className="glass-card p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Water Volume</p>
            <p className="mt-1 font-display text-3xl font-bold">
              {displayReading?.water_volume_liters !== null && displayReading?.water_volume_liters !== undefined
                ? `${displayReading.water_volume_liters.toFixed(1)} L`
                : "—"}
            </p>
          </div>

          <div className="glass-card p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Water Height</p>
            <p className="mt-1 font-display text-3xl font-bold">
              {displayReading?.water_height_cm !== null && displayReading?.water_height_cm !== undefined
                ? `${displayReading.water_height_cm.toFixed(1)} cm`
                : "—"}
            </p>
          </div>

          <div className="glass-card p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Sensor Distance</p>
            <p className="mt-1 font-display text-3xl font-bold">
              {displayReading?.distance_cm !== null && displayReading?.distance_cm !== undefined
                ? `${displayReading.distance_cm.toFixed(1)} cm`
                : "—"}
            </p>
          </div>

          <div className="glass-card p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Connection & Sensor</p>
            <div className="mt-2 flex items-center gap-2 text-sm font-semibold">
              {bleConnected ? (
                <Bluetooth className="h-4 w-4 text-cyan-500" />
              ) : (
                <Wifi className="h-4 w-4 text-sky-500" />
              )}
              <span>{connLabel}</span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Sensor: {latestReading?.sensor_status || "waiting"}
            </p>
          </div>
        </div>
      </div>

      {/* Compact In-App Floating PiP Card fallback */}
      {miniFloating && (
        <div className="fixed bottom-4 left-4 z-40 w-64 rounded-2xl border border-sky-400/50 bg-navy-950/95 p-4 text-white shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between text-[11px] text-sky-300">
            <span className="font-bold uppercase tracking-wider">AquaSense Mini</span>
            <button type="button" onClick={() => setMiniFloating(false)} className="hover:underline">
              Close
            </button>
          </div>
          <p className="mt-1 font-display text-3xl font-bold">
            {displayReading?.water_percentage !== null && displayReading?.water_percentage !== undefined
              ? `${displayReading.water_percentage.toFixed(1)}%`
              : "—"}
          </p>
          <p className="text-xs text-slate-300">
            {displayReading?.water_volume_liters ?? "—"} L • S1 {displayReading?.distance_1_cm?.toFixed(1) ?? "—"} cm
            • S2 {displayReading?.distance_2_cm?.toFixed(1) ?? "—"} cm • pH {displayReading?.ph?.toFixed(2) ?? "—"}
          </p>
        </div>
      )}
    </div>
  );
};
