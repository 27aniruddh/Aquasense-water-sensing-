import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SensorReading, TankConfig } from "../src/types/aquasense";
import { TankSensors } from "../src/components/dashboard/TankSensors";
import { evaluateLocalReading } from "../src/utils/waterCalc";

const config: TankConfig = {
  device_id: "AQUASENSE_001",
  tank_name: "Test Tank",
  tank_shape: "square",
  sensor_type: "HC-SR04",
  tank_height_cm: 100,
  tank_width_cm: 100,
  tank_length_cm: 100,
  tank_diameter_cm: 100,
  total_capacity_liters: 1000,
  sensor_offset_cm: 15,
  min_measurable_cm: 2,
  max_measurable_cm: 400,
  blind_zone_cm: 2,
  sampling_interval_ms: 2000,
  median_window: 5,
  ema_enabled: false,
  ema_alpha: 0.35,
  custom_table: [],
  empty_distance_cm: 125,
  full_distance_cm: 25,
  calibration_valid: true,
  calibration_note: "Test",
  last_calibrated_at: null,
  updated_at: "2026-12-15T00:00:00Z",
};

function renderSensors(reading: SensorReading): string {
  return renderToStaticMarkup(createElement(TankSensors, { reading, config }));
}

describe("dual-sensor dashboard readings", () => {
  it("explains when telemetry contains only the legacy single-distance value", () => {
    const reading = {
      ...evaluateLocalReading(75, config),
      distance_cm: 75,
      raw_distance_cm: 75,
      is_stale: true,
    };

    expect(renderSensors(reading)).toContain("Dual-sensor readings are not arriving.");
  });

  it("shows both channel values and an immediate high-difference alert", () => {
    const reading = {
      ...evaluateLocalReading(60, config),
      distance_1_cm: 70,
      distance_2_cm: 50,
      timestamp: new Date().toISOString(),
    };
    const markup = renderSensors(reading);

    expect(markup).toContain("70.00 cm");
    expect(markup).toContain("50.00 cm");
    expect(markup).toContain("Possible water-surface waves or sensor mismatch");
    expect(markup).not.toContain("Dual-sensor readings are not arriving.");
  });

  it("warns when the live dual-channel packet has no Sensor 2 echo", () => {
    const reading = {
      ...evaluateLocalReading(70, config),
      distance_1_cm: 70,
      distance_2_cm: null,
      timestamp: new Date().toISOString(),
    };

    expect(renderSensors(reading)).toContain("Sensor 2 is not reporting.");
  });

  it("shows a colored, positioned pH scale with all three current sensor readings", () => {
    const reading = {
      ...evaluateLocalReading(43.55, config),
      distance_1_cm: 66.7,
      distance_2_cm: 20.4,
      ph: 7.42,
      ph_mv: 1660,
      timestamp: new Date().toISOString(),
    };
    const markup = renderSensors(reading);

    expect(markup).toContain("66.70 cm");
    expect(markup).toContain("20.40 cm");
    expect(markup).toContain("7.42");
    expect(markup).toContain("pH color scale from 0 to 14, current value 7.42");
    expect(markup).toContain("Acidic");
    expect(markup).toContain("Neutral");
    expect(markup).toContain("Alkaline");
    expect(markup).toContain("left:53%");
  });

  it("does not invent a pH value before the probe has been calibrated", () => {
    const reading = {
      ...evaluateLocalReading(50, config),
      ph: null,
      ph_mv: 1650,
      timestamp: new Date().toISOString(),
    };
    const markup = renderSensors(reading);

    expect(markup).toContain("Waiting for a calibrated pH reading");
    expect(markup).toContain("1650 mV · Check calibration");
    expect(markup).toContain("pH color scale from 0 to 14, no current reading");
  });
});
