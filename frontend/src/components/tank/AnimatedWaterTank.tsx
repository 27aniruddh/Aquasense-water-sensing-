import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, WifiOff } from "lucide-react";
import type { SensorReading, TankConfig } from "../../types/aquasense";
import { getDualSensorDifferenceCm } from "../../utils/channels";
import { evaluateLocalReading, formatRelativeTime } from "../../utils/waterCalc";

interface AnimatedWaterTankProps {
  reading: SensorReading | null;
  latestRawReading: SensorReading | null;
  tankConfig: TankConfig;
  isFrozenStale: boolean;
  showBlindZone: boolean;
  reducedMotion: boolean;
  isSimulation?: boolean;
  compact?: boolean;
}

const BAND_COLORS: Record<
  string,
  { top: string; bottom: string; waveFront: string; waveBack: string; glow: string; badge: string }
> = {
  red: {
    top: "#f87171",
    bottom: "#dc2626",
    waveFront: "#ef4444",
    waveBack: "#fca5a5",
    glow: "rgba(239, 68, 68, 0.35)",
    badge: "bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30",
  },
  orange: {
    top: "#fb923c",
    bottom: "#ea580c",
    waveFront: "#f97316",
    waveBack: "#fdba74",
    glow: "rgba(249, 115, 22, 0.35)",
    badge: "bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/30",
  },
  blue: {
    top: "#38bdf8",
    bottom: "#0284c7",
    waveFront: "#0ea5e9",
    waveBack: "#7dd3fc",
    glow: "rgba(14, 165, 233, 0.35)",
    badge: "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30",
  },
  cyan: {
    top: "#22d3ee",
    bottom: "#0891b2",
    waveFront: "#06b6d4",
    waveBack: "#67e8f9",
    glow: "rgba(6, 182, 212, 0.38)",
    badge: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border-cyan-500/30",
  },
  green: {
    top: "#34d399",
    bottom: "#059669",
    waveFront: "#10b981",
    waveBack: "#6ee7b7",
    glow: "rgba(16, 185, 129, 0.38)",
    badge: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
  },
  slate: {
    top: "#94a3b8",
    bottom: "#475569",
    waveFront: "#64748b",
    waveBack: "#cbd5e1",
    glow: "rgba(100, 116, 139, 0.25)",
    badge: "bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30",
  },
};

export const AnimatedWaterTank: React.FC<AnimatedWaterTankProps> = ({
  reading,
  latestRawReading,
  tankConfig,
  isFrozenStale,
  showBlindZone,
  reducedMotion,
  isSimulation = false,
  compact = false,
}) => {
  const targetPct = reading?.water_percentage ?? 0;
  const [smoothPct, setSmoothPct] = useState(targetPct);
  const currentPctRef = useRef(targetPct);
  const [sonarPhase, setSonarPhase] = useState(0);

  // Smooth exponential interpolation for water level transitions
  useEffect(() => {
    if (reducedMotion) {
      currentPctRef.current = targetPct;
      setSmoothPct(targetPct);
      return;
    }
    let rafId = 0;
    const step = () => {
      const diff = targetPct - currentPctRef.current;
      if (Math.abs(diff) < 0.08) {
        currentPctRef.current = targetPct;
        setSmoothPct(targetPct);
        return;
      }
      currentPctRef.current += diff * 0.12;
      setSmoothPct(currentPctRef.current);
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [targetPct, reducedMotion]);

  // Ultrasonic TX -> Water -> RX animation loop (pauses when disconnected/faulted or reduced-motion)
  useEffect(() => {
    if (isFrozenStale || reducedMotion) return;
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setSonarPhase((p) => (p + dt * 0.55) % 1);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isFrozenStale, reducedMotion]);

  const band = BAND_COLORS[reading?.status_color ?? "blue"] || BAND_COLORS.blue;

  // SVG Coordinate Geometry
  const W = 420;
  const H = 460;
  const tankLeft = 104;
  const tankRight = 316;
  const tankWidth = tankRight - tankLeft; // 212
  const sensorY = 54;
  const tankTop = 94;
  const tankBottom = 414;
  const tankHeightPx = tankBottom - tankTop; // 320

  // Compute physical scale mapping from sensor face down to empty bottom
  const maxSpanCm = Math.max(10, tankConfig.empty_distance_cm);
  const fullRatioFromTop = Math.min(0.45, Math.max(0.06, tankConfig.full_distance_cm / maxSpanCm));
  const fullLineY = tankTop + fullRatioFromTop * 40; // Upper water calibration mark near top of tank
  const emptyLineY = tankBottom - 10; // Lower water calibration mark near bottom
  const usablePx = emptyLineY - fullLineY;

  const waterSurfaceY = emptyLineY - (Math.max(0, Math.min(100, smoothPct)) / 100) * usablePx;
  const waterHeightPx = Math.max(0, tankBottom - waterSurfaceY);

  // Blind zone band measured downward from sensor face
  const blindZoneBottomY = Math.min(
    tankBottom - 20,
    sensorY + (tankConfig.blind_zone_cm / Math.max(40, tankConfig.empty_distance_cm)) * (emptyLineY - sensorY)
  );

  const sensorSource = isSimulation ? null : latestRawReading;
  const hasDualSensorChannels =
    sensorSource?.distance_1_cm != null || sensorSource?.distance_2_cm != null;
  const sensorDistances = [
    hasDualSensorChannels
      ? sensorSource?.distance_1_cm ?? null
      : sensorSource?.raw_distance_cm ?? sensorSource?.distance_cm ?? null,
    hasDualSensorChannels ? sensorSource?.distance_2_cm ?? null : null,
  ];
  const sensorPositions = [tankLeft + 55, tankRight - 55];
  const sensorSurfaceYs = sensorDistances.map((distanceCm) => {
    if (distanceCm == null) return null;
    const evaluated = evaluateLocalReading(distanceCm, tankConfig);
    if (!evaluated.sensor_valid || evaluated.water_percentage == null) return null;
    return emptyLineY - (evaluated.water_percentage / 100) * usablePx;
  });
  const sensorDifferenceCm = isFrozenStale
    ? null
    : getDualSensorDifferenceCm(sensorDistances[0], sensorDistances[1]);
  const waveTurbulencePx =
    sensorDifferenceCm !== null && sensorDifferenceCm > 15
      ? Math.min(20, 9 + (sensorDifferenceCm - 15) * 0.4)
      : 9;

  const sonarPulse = (index: number) => {
    const phase = (sonarPhase + index * 0.5) % 1;
    const isTxPhase = phase < 0.5;
    const travelFrac = isTxPhase ? phase * 2 : 1 - (phase - 0.5) * 2;
    const surfaceY = sensorSurfaceYs[index] ?? waterSurfaceY;
    const sonarEndY = Math.max(sensorY + 30, surfaceY);
    const pulseY = sensorY + 18 + travelFrac * (sonarEndY - (sensorY + 18));
    return { pulseY, isTxPhase };
  };

  const isCylindrical = tankConfig.tank_shape === "cylindrical";
  const animatedLiters = reading
    ? ((smoothPct / 100) * tankConfig.total_capacity_liters).toFixed(0)
    : "—";

  const bubbles = useMemo(
    () => [
      { cx: tankLeft + 38, r: 4, delay: "0s" },
      { cx: tankLeft + 88, r: 3, delay: "1.3s" },
      { cx: tankLeft + 135, r: 5, delay: "2.4s" },
      { cx: tankLeft + 174, r: 3.5, delay: "0.7s" },
    ],
    []
  );

  const faultBanner = useMemo(() => {
    if (latestRawReading && !latestRawReading.sensor_valid) {
      return {
        title: latestRawReading.status_label || "Sensor Fault",
        detail:
          latestRawReading.error_reason ||
          `Invalid ultrasonic reading (${latestRawReading.sensor_status}) — frozen at last valid level`,
      };
    }
    if (isFrozenStale) {
      return {
        title: "ESP32 Disconnected / Stale Data",
        detail: reading
          ? `Frozen at last valid reading (${formatRelativeTime(reading.timestamp)})`
          : "Waiting for live ESP32 ultrasonic telemetry...",
      };
    }
    return null;
  }, [isFrozenStale, latestRawReading, reading]);

  const clipId = useMemo(() => `tank-clip-${Math.random().toString(36).slice(2, 7)}`, []);

  return (
    <div className="relative flex flex-col items-center justify-center w-full select-none">
      {/* Status Banner Overlay when Disconnected / Faulted */}
      {faultBanner && (
        <div
          role="status"
          className="mb-3 flex items-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-200 backdrop-blur-sm"
        >
          {latestRawReading && !latestRawReading.sensor_valid ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
          ) : (
            <WifiOff className="h-4 w-4 shrink-0 text-amber-500" />
          )}
          <div>
            <span className="font-semibold">{faultBanner.title}: </span>
            <span className="opacity-90">{faultBanner.detail}</span>
          </div>
        </div>
      )}

      <div
        className={`relative w-full ${compact ? "max-w-[330px]" : "max-w-[420px]"} transition-opacity duration-500 ${
          isFrozenStale ? "opacity-65 saturate-75" : "opacity-100"
        }`}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto drop-shadow-xl"
          role="img"
          aria-label={`Interactive water tank at ${smoothPct.toFixed(1)} percent (${animatedLiters} litres). Sensor 1: ${sensorDistances[0] == null ? "no reading" : `${sensorDistances[0].toFixed(1)} centimetres`}. Sensor 2: ${sensorDistances[1] == null ? "no reading" : `${sensorDistances[1].toFixed(1)} centimetres`}.`}
        >
          <defs>
            <linearGradient id={`water-grad-${clipId}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor={band.top} stopOpacity="0.92" />
              <stop offset="100%" stopColor={band.bottom} stopOpacity="0.98" />
            </linearGradient>

            <linearGradient id={`glass-wall-${clipId}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.42)" />
              <stop offset="14%" stopColor="rgba(255,255,255,0.12)" />
              <stop offset="50%" stopColor="rgba(14,165,233,0.03)" />
              <stop offset="86%" stopColor="rgba(255,255,255,0.14)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0.34)" />
            </linearGradient>

            <pattern id={`blind-hatch-${clipId}`} width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(249,115,22,0.35)" strokeWidth="2.5" />
            </pattern>

            <clipPath id={clipId}>
              {isCylindrical ? (
                <path
                  d={`M ${tankLeft} ${tankTop + 14}
                      A ${tankWidth / 2} 14 0 0 1 ${tankRight} ${tankTop + 14}
                      L ${tankRight} ${tankBottom - 14}
                      A ${tankWidth / 2} 14 0 0 1 ${tankLeft} ${tankBottom - 14}
                      Z`}
                />
              ) : (
                <rect x={tankLeft} y={tankTop} width={tankWidth} height={tankHeightPx} rx="14" />
              )}
            </clipPath>
          </defs>

          {/* Simulation Watermark inside SVG if Demo Mode active */}
          {isSimulation && (
            <text
              x={W / 2}
              y={22}
              textAnchor="middle"
              className="fill-amber-500 text-[11px] font-bold tracking-[0.2em]"
            >
              SIMULATION MODE
            </text>
          )}

          {/* Mounting Bracket and paired ultrasonic probes */}
          <line x1={tankLeft + 26} y1={sensorY - 12} x2={tankRight - 26} y2={sensorY - 12} stroke="#64748b" strokeWidth="3" strokeLinecap="round" />
          <line x1={tankLeft + 26} y1={sensorY - 12} x2={tankLeft + 26} y2={tankTop + 8} stroke="#64748b" strokeWidth="2" strokeDasharray="3 3" />
          <line x1={tankRight - 26} y1={sensorY - 12} x2={tankRight - 26} y2={tankTop + 8} stroke="#64748b" strokeWidth="2" strokeDasharray="3 3" />

          {sensorPositions.map((x, index) => (
            <g key={`sensor-${index}`}>
              <rect
                x={x - 21}
                y={sensorY - 18}
                width="42"
                height="21"
                rx="6"
                fill="#0f172a"
                stroke={index === 0 ? "#38bdf8" : "#a78bfa"}
                strokeWidth="1.6"
              />
              <text
                x={x}
                y={sensorY - 5}
                textAnchor="middle"
                fill="#e0f2fe"
                fontSize="8"
                fontWeight="700"
              >
                SENSOR {index + 1}
              </text>
              {tankConfig.sensor_type === "HC-SR04" ? (
                <>
                  <circle cx={x - 6} cy={sensorY + 5} r="5" fill="#334155" stroke="#94a3b8" strokeWidth="1.2" />
                  <circle cx={x + 6} cy={sensorY + 5} r="5" fill="#334155" stroke="#94a3b8" strokeWidth="1.2" />
                </>
              ) : (
                <g>
                  <rect x={x - 7} y={sensorY + 1} width="14" height="8" rx="3" fill="#1e293b" stroke="#38bdf8" strokeWidth="1.2" />
                  <circle cx={x} cy={sensorY + 5} r="2.2" fill={index === 0 ? "#38bdf8" : "#a78bfa"} />
                </g>
              )}
            </g>
          ))}

          {/* Left Measurement Scale in Centimetres */}
          <g className="text-[10px] fill-slate-500 dark:fill-slate-400">
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = emptyLineY - frac * usablePx;
              const cmVal = Math.round(frac * tankConfig.tank_height_cm);
              return (
                <g key={`cm-${frac}`}>
                  <line x1={tankLeft - 14} y1={y} x2={tankLeft - 5} y2={y} stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" />
                  <text x={tankLeft - 18} y={y + 3.5} textAnchor="end" fontSize="10">
                    {cmVal} cm
                  </text>
                </g>
              );
            })}
          </g>

          {/* Right Percentage Scale (0% - 100%) */}
          <g className="text-[10px] fill-slate-500 dark:fill-slate-400">
            {[0, 25, 50, 75, 100].map((pctTick) => {
              const y = emptyLineY - (pctTick / 100) * usablePx;
              return (
                <g key={`pct-${pctTick}`}>
                  <line x1={tankRight + 5} y1={y} x2={tankRight + 14} y2={y} stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" />
                  <text x={tankRight + 18} y={y + 3.5} textAnchor="start" fontSize="10">
                    {pctTick}%
                  </text>
                </g>
              );
            })}
          </g>

          {/* Tank Interior Clipped Contents (Blind Zone + Animated Water + Bubbles + Specular) */}
          <g clipPath={`url(#${clipId})`}>
            {/* Subtle interior background */}
            <rect
              x={tankLeft}
              y={tankTop}
              width={tankWidth}
              height={tankHeightPx}
              fill="rgba(148, 163, 184, 0.08)"
            />

            {/* Sensor Blind Zone Overlay (when requested or triggered) */}
            {(showBlindZone || latestRawReading?.blind_zone_warning) && blindZoneBottomY > tankTop && (
              <g>
                <rect
                  x={tankLeft}
                  y={tankTop}
                  width={tankWidth}
                  height={Math.max(0, blindZoneBottomY - tankTop)}
                  fill={`url(#blind-hatch-${clipId})`}
                />
                <line
                  x1={tankLeft}
                  y1={blindZoneBottomY}
                  x2={tankRight}
                  y2={blindZoneBottomY}
                  stroke="#f97316"
                  strokeWidth="1.3"
                  strokeDasharray="4 3"
                />
                <text
                  x={tankLeft + tankWidth / 2}
                  y={Math.min(blindZoneBottomY - 5, tankTop + 26)}
                  textAnchor="middle"
                  fill="#ea580c"
                  fontSize="9.5"
                  fontWeight="700"
                >
                  BLIND ZONE (&lt; {tankConfig.blind_zone_cm} cm)
                </text>
              </g>
            )}

            {/* Back Wave Layer */}
            {waterHeightPx > 1 && (
              <g transform={`translate(0, ${waterSurfaceY})`}>
                <g className={!isFrozenStale && !reducedMotion ? "animate-wave-fast" : ""}>
                  <path
                    d={`M 0 4 Q 53 ${4 - waveTurbulencePx}, 106 4 T 212 4 T 318 4 T 424 4 L 424 ${waterHeightPx + 30} L 0 ${waterHeightPx + 30} Z`}
                    fill={band.waveBack}
                    opacity="0.45"
                  />
                </g>

                {/* Primary Water Body + Front Wave */}
                <g className={!isFrozenStale && !reducedMotion ? "animate-wave-slow" : ""}>
                  <path
                    d={`M 0 0 Q 53 ${waveTurbulencePx}, 106 0 T 212 0 T 318 0 T 424 0 L 424 ${waterHeightPx + 30} L 0 ${waterHeightPx + 30} Z`}
                    fill={`url(#water-grad-${clipId})`}
                  />
                </g>

                {/* Surface Reflection Line */}
                <ellipse
                  cx={tankLeft + tankWidth / 2}
                  cy="2"
                  rx={tankWidth * 0.44}
                  ry="5"
                  fill="rgba(255,255,255,0.28)"
                />
              </g>
            )}

            {/* Floating Bubbles */}
            {!isFrozenStale && !reducedMotion && waterHeightPx > 32 && (
              <g>
                {bubbles.map((b, i) => (
                  <circle
                    key={i}
                    cx={b.cx}
                    cy={tankBottom - 16}
                    r={b.r}
                    fill="rgba(255,255,255,0.52)"
                    className="animate-bubble"
                    style={{ animationDelay: b.delay }}
                  />
                ))}
              </g>
            )}

            {/* Translucent Glass Reflection Overlay */}
            <rect
              x={tankLeft}
              y={tankTop}
              width={tankWidth}
              height={tankHeightPx}
              fill={`url(#glass-wall-${clipId})`}
              pointerEvents="none"
            />
          </g>

          {/* Upper (Full 100%) and Lower (Empty 0%) Limit Lines */}
          <line x1={tankLeft + 4} y1={fullLineY} x2={tankRight - 4} y2={fullLineY} stroke="#10b981" strokeWidth="1.2" strokeDasharray="5 4" opacity="0.75" />
          <line x1={tankLeft + 4} y1={emptyLineY} x2={tankRight - 4} y2={emptyLineY} stroke="#ef4444" strokeWidth="1.2" strokeDasharray="5 4" opacity="0.75" />

          {/* Tank Outer Shell */}
          {isCylindrical ? (
            <>
              <ellipse
                cx={W / 2}
                cy={tankTop + 14}
                rx={tankWidth / 2}
                ry="14"
                fill="rgba(186, 230, 253, 0.14)"
                stroke="rgba(56, 189, 248, 0.55)"
                strokeWidth="2"
              />
              <path
                d={`M ${tankLeft} ${tankTop + 14}
                    L ${tankLeft} ${tankBottom - 14}
                    A ${tankWidth / 2} 14 0 0 0 ${tankRight} ${tankBottom - 14}
                    L ${tankRight} ${tankTop + 14}`}
                fill="none"
                stroke="rgba(56, 189, 248, 0.55)"
                strokeWidth="2.2"
              />
              <ellipse
                cx={W / 2}
                cy={tankBottom - 14}
                rx={tankWidth / 2}
                ry="14"
                fill="none"
                stroke="rgba(56, 189, 248, 0.25)"
                strokeWidth="1.2"
              />
            </>
          ) : (
            <rect
              x={tankLeft}
              y={tankTop}
              width={tankWidth}
              height={tankHeightPx}
              rx="14"
              fill="none"
              stroke="rgba(56, 189, 248, 0.55)"
              strokeWidth="2.2"
            />
          )}

          {/* Independent ultrasonic pulses for both probes */}
          {!isFrozenStale && !reducedMotion && (
            <g pointerEvents="none">
              {sensorSurfaceYs.map((surfaceY, index) => {
                if (surfaceY === null) return null;
                const { pulseY, isTxPhase } = sonarPulse(index);
                const x = sensorPositions[index];
                const pulseColor = index === 0 ? "#22d3ee" : "#a78bfa";
                return (
                  <g key={`pulse-${index}`}>
                    <path
                      d={`M ${x - 14} ${pulseY} Q ${x} ${pulseY + (isTxPhase ? 8 : -8)}, ${x + 14} ${pulseY}`}
                      fill="none"
                      stroke={pulseColor}
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      opacity="0.9"
                    />
                    <path
                      d={`M ${x - 9} ${pulseY + (isTxPhase ? -6 : 6)} Q ${x} ${pulseY + (isTxPhase ? 1 : -1)}, ${x + 9} ${pulseY + (isTxPhase ? -6 : 6)}`}
                      fill="none"
                      stroke={pulseColor}
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      opacity="0.6"
                    />
                  </g>
                );
              })}
            </g>
          )}

          {/* Independent distance traces from each probe to its measured surface */}
          {sensorSurfaceYs.map((surfaceY, index) => {
            const distanceCm = sensorDistances[index];
            if (surfaceY === null || distanceCm == null) return null;
            const x = sensorPositions[index];
            const labelX = index === 0 ? tankLeft + 3 : tankRight - 53;
            const labelY = Math.max(tankTop + 12, (sensorY + 10 + surfaceY) / 2 - 9);
            const sensorColor = index === 0 ? "#38bdf8" : "#a78bfa";
            return (
              <g key={`distance-${index}`}>
                <line
                  x1={x}
                  y1={sensorY + 10}
                  x2={x}
                  y2={Math.max(sensorY + 20, surfaceY)}
                  stroke={sensorColor}
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
                <circle cx={x} cy={sensorY + 10} r="3" fill={sensorColor} />
                <circle cx={x} cy={Math.max(sensorY + 20, surfaceY)} r="3" fill={sensorColor} />
                <rect
                  x={labelX}
                  y={labelY}
                  width="50"
                  height="18"
                  rx="5"
                  fill="rgba(15, 23, 42, 0.85)"
                  stroke={sensorColor}
                  strokeWidth="1"
                />
                <text
                  x={labelX + 25}
                  y={labelY + 12}
                  textAnchor="middle"
                  fill="#f0f9ff"
                  fontSize="8"
                  fontWeight="700"
                >
                  {`S${index + 1} ${distanceCm.toFixed(1)}cm`}
                </text>
              </g>
            );
          })}

          {/* Center Water Percentage & Volume Readout */}
          <g transform={`translate(${W / 2}, ${tankTop + tankHeightPx * 0.54})`}>
            <rect
              x="-66"
              y="-36"
              width="132"
              height="68"
              rx="14"
              fill="rgba(8, 17, 34, 0.56)"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1"
            />
            <text
              x="0"
              y="-3"
              textAnchor="middle"
              fill="#ffffff"
              fontSize="28"
              fontWeight="700"
              className="font-display"
            >
              {reading ? `${smoothPct.toFixed(1)}%` : "—"}
            </text>
            <text x="0" y="19" textAnchor="middle" fill="#bae6fd" fontSize="12" fontWeight="600">
              {reading ? `${animatedLiters} / ${tankConfig.total_capacity_liters} L` : "No Telemetry"}
            </text>
          </g>
        </svg>
      </div>

      {/* Color Legend Pill Bar */}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[11px]">
        <span className={`rounded-full border px-2.5 py-0.5 font-semibold ${band.badge}`}>
          {reading ? `${reading.status_label} (${reading.water_percentage?.toFixed(1)}%)` : "Awaiting Data"}
        </span>
        <span className="text-slate-500 dark:text-slate-400">
          Shape: <strong className="capitalize">{tankConfig.tank_shape}</strong>
        </span>
      </div>
    </div>
  );
};
