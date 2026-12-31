import { AlertTriangle, FlaskConical, Waves } from "lucide-react";
import type { SensorReading, TankConfig } from "../../types/aquasense";
import { evaluateLocalReading } from "../../utils/waterCalc";
import {
  DUAL_SENSOR_DIFFERENCE_THRESHOLD_CM,
  getDualSensorDifferenceCm,
  phLabel,
} from "../../utils/channels";
import { MetricCard } from "./MetricCard";

function PhScale({value}: {value: number | null}) {
  const markerPosition = value == null ? null : Math.max(0, Math.min(14, value)) / 14 * 100;
  return (
    <div className="glass-card space-y-3 p-4 sm:col-span-2 lg:col-span-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">pH color scale</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {value == null ? "Waiting for a calibrated pH reading" : `${phLabel(value)} water`}
          </p>
        </div>
        <span className="font-display text-xl font-bold text-slate-900 dark:text-white">
          {value == null ? "—" : value.toFixed(2)}
          <span className="ml-1 text-xs font-medium text-slate-500 dark:text-slate-400">pH</span>
        </span>
      </div>
      <div
        role="img"
        aria-label={`pH color scale from 0 to 14${value == null ? ", no current reading" : `, current value ${value.toFixed(2)}`}`}
        className="relative h-4 rounded-full"
        style={{
          background: "linear-gradient(90deg, #b91c1c 0%, #ef4444 14%, #f97316 28%, #facc15 42%, #22c55e 50%, #14b8a6 64%, #3b82f6 80%, #7c3aed 100%)",
        }}
      >
        {markerPosition !== null && (
          <span
            aria-hidden="true"
            className="ph-scale-marker absolute top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-slate-900 shadow-lg transition-[left] duration-700 ease-out motion-reduce:transition-none"
            style={{left: `${markerPosition}%`}}
          />
        )}
      </div>
      <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
        <span><strong>0</strong> · Acidic</span>
        <span><strong>7</strong> · Neutral</span>
        <span><strong>14</strong> · Alkaline</span>
      </div>
    </div>
  );
}

export function TankSensors({reading, config}: {reading: SensorReading | null; config: TankConfig}) {
  const fresh = reading && !reading.is_stale && Date.now() - Date.parse(reading.timestamp) < 30000;
  const current = fresh ? reading : null;
  const hasDualChannels = reading?.distance_1_cm != null || reading?.distance_2_cm != null;
  const legacySingleChannel =
    reading != null &&
    !hasDualChannels &&
    (reading.raw_distance_cm != null || reading.distance_cm != null);
  const dual = current?.distance_1_cm != null || current?.distance_2_cm != null;
  const distances = [
    dual ? current?.distance_1_cm : current?.raw_distance_cm ?? current?.distance_cm,
    dual ? current?.distance_2_cm : null,
  ];
  const results = distances.map((cm) => cm == null ? null : evaluateLocalReading(cm, config));
  const difference = getDualSensorDifferenceCm(distances[0], distances[1]);
  const disagreement =
    difference !== null &&
    difference > DUAL_SENSOR_DIFFERENCE_THRESHOLD_CM &&
    distances.every(cm => cm != null && cm > 0);
  const missingSensor =
    dual && (distances[0] == null) !== (distances[1] == null)
      ? distances[0] == null ? "Sensor 1" : "Sensor 2"
      : null;
  const ph = current?.ph;
  const mv = current?.ph_mv;
  const missing = reading && !fresh ? "Stale data" : "Awaiting reading";
  return (
    <section aria-label="Tank sensors" className="space-y-3">
      <div className="flex items-center justify-between text-sm font-semibold">
        <h2>Tank sensors</h2>
        <span className="flex items-center gap-2 text-xs tabular-nums">
          {current ? <>
            <span key={current.timestamp} className="sensor-update h-2 w-2 rounded-full bg-emerald-500" />
            Live &middot; {current.connection_type === "serial" ? "USB" : current.connection_type} &middot; {new Date(current.timestamp).toLocaleTimeString()}
          </> : missing}
        </span>
      </div>
      {legacySingleChannel && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong>Dual-sensor readings are not arriving.</strong> This reading contains only one sensor channel.
            Reconnect Bluetooth to receive both distances and pH. Check that the ESP32 sends all three values.
          </p>
        </div>
      )}
      {disagreement && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong>Possible water-surface waves or sensor mismatch:</strong> the sensors differ by{" "}
            {difference.toFixed(1)} cm. The combined tank level may be unreliable. Check alignment and echo paths.
          </p>
        </div>
      )}
      {missingSensor && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p><strong>{missingSensor} is not reporting.</strong> Check its connection and echo path.</p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {distances.map((cm, i) => {
        const result = results[i];
        const detail = result?.water_percentage != null
          ? result.water_percentage.toFixed(1) + "% water level"
          : result?.status_label ?? missing;
        return <MetricCard key={i} label={dual ? (i === 0 ? "Sensor 1 · GPIO 18/19" : "Sensor 2 · GPIO 25/26") : config.sensor_type + " · Sensor " + (i + 1)}
          value={cm == null ? "—" : cm.toFixed(2) + " cm"}
          sublabel={detail} icon={<Waves className="h-5 w-5" />}
          accent={!result ? "slate" : result.sensor_valid ? "cyan" : "amber"} />;
      })}
      <MetricCard label="Water pH · GPIO 34" value={ph == null ? "—" : ph.toFixed(2)}
        sublabel={ph != null ? phLabel(ph) + (mv != null ? " · " + mv.toFixed(0) + " mV" : "") : mv != null ? mv.toFixed(0) + " mV · Check calibration" : missing}
        icon={<FlaskConical className="h-5 w-5" />}
        accent={ph == null ? "slate" : ph < 7 ? "amber" : ph > 7 ? "sky" : "emerald"} />
      <PhScale value={ph ?? null} />
      {difference !== null && (
        <div className="glass-card flex items-center justify-between p-4 text-sm">
          <span className="text-slate-500 dark:text-slate-400">Sensor difference</span>
          <strong className={disagreement ? "text-amber-600 dark:text-amber-300" : "text-cyan-600 dark:text-cyan-300"}>
            {difference.toFixed(1)} cm
          </strong>
        </div>
      )}
      </div>
    </section>
  );
}
