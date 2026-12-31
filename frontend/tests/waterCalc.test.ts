import { describe, expect, it } from "vitest";
import type { TankConfig } from "../src/types/aquasense";
import { calculateGeometricCapacityLiters, evaluateLocalReading } from "../src/utils/waterCalc";

const DEFAULT_CFG: TankConfig = {
  device_id: "AQUASENSE_001",
  tank_name: "Test Tank",
  tank_shape: "cylindrical",
  sensor_type: "AJ-SR04M",
  tank_height_cm: 100,
  tank_width_cm: 100,
  tank_length_cm: 100,
  tank_diameter_cm: 112.84,
  total_capacity_liters: 1000,
  sensor_offset_cm: 25,
  min_measurable_cm: 20,
  max_measurable_cm: 150,
  blind_zone_cm: 20,
  sampling_interval_ms: 2000,
  median_window: 5,
  ema_enabled: false,
  ema_alpha: 0.35,
  custom_table: [],
  empty_distance_cm: 125,
  full_distance_cm: 25,
  calibration_valid: true,
  calibration_note: "Default",
  last_calibrated_at: null,
  updated_at: "2026-12-15T00:00:00Z",
};

describe("AquaSense water calculation suite", () => {
  it("handles empty tank accurately", () => {
    const res = evaluateLocalReading(125, DEFAULT_CFG);
    expect(res.sensor_valid).toBe(true);
    expect(res.water_percentage).toBe(0);
    expect(res.water_volume_liters).toBe(0);
    expect(res.remaining_capacity_liters).toBe(1000);
    expect(res.status_color).toBe("red");
  });

  it("handles full tank accurately", () => {
    const res = evaluateLocalReading(25, DEFAULT_CFG);
    expect(res.sensor_valid).toBe(true);
    expect(res.water_percentage).toBe(100);
    expect(res.water_volume_liters).toBe(1000);
    expect(res.remaining_capacity_liters).toBe(0);
    expect(res.status_color).toBe("green");
  });

  it("handles half-filled tank accurately", () => {
    const res = evaluateLocalReading(75, DEFAULT_CFG);
    expect(res.sensor_valid).toBe(true);
    expect(res.water_height_cm).toBe(50);
    expect(res.water_percentage).toBe(50);
    expect(res.water_volume_liters).toBe(500);
    expect(res.status_color).toBe("blue");
  });

  it("rejects blind zone readings without fabricating levels", () => {
    const res = evaluateLocalReading(15, DEFAULT_CFG);
    expect(res.sensor_valid).toBe(false);
    expect(res.sensor_status).toBe("blind_zone_violation");
    expect(res.blind_zone_warning).toBe(true);
    expect(res.water_percentage).toBeNull();
  });

  it("rejects abnormal out-of-range 604 cm readings", () => {
    const res = evaluateLocalReading(604, DEFAULT_CFG);
    expect(res.sensor_valid).toBe(false);
    expect(res.sensor_status).toBe("out_of_range");
    expect(res.water_percentage).toBeNull();
  });

  it("rejects invalid echo timeout", () => {
    const res = evaluateLocalReading(null, DEFAULT_CFG, { sensorValid: false });
    expect(res.sensor_valid).toBe(false);
    expect(res.sensor_status).toBe("timeout_no_echo");
    expect(res.water_volume_liters).toBeNull();
  });

  it("computes rectangular and cylindrical capacities", () => {
    expect(calculateGeometricCapacityLiters("rectangular", 100, 100, 100, 0)).toBe(1000);
    expect(calculateGeometricCapacityLiters("cylindrical", 100, 0, 0, 112.838)).toBeCloseTo(1000, 0);
  });
});

import { decodeTelemetry, parseDistance } from "../src/utils/distance";

it("maps the installed AJ-SR04M calibration to empty, half and full", () => {
  const cfg = { ...DEFAULT_CFG, empty_distance_cm: 73, full_distance_cm: 44 };
  for (const [cm, pct] of [[73, 0], [58.5, 50], [44, 100]]) {
    const value = parseDistance("[SENSOR] dist=" + cm + " cm  height=0 cm  level=0%");
    expect(evaluateLocalReading(value ?? null, cfg).water_percentage).toBe(pct);
  }
  expect(parseDistance("[SENSOR] INVALID status=timeout raw=0 cm")).toBeNull();
  expect(parseDistance("Distance: 58.5 cm")).toBe(58.5);
  expect(parseDistance("[BOOT] Device=23")).toBeUndefined();
  expect(evaluateLocalReading(12, cfg).water_percentage).toBeNull();
  expect(decodeTelemetry('{"ack":true}')).toBeUndefined();
  expect(decodeTelemetry('{"distance":"58.5 cm"}').distance_cm).toBe(58.5);
  expect(decodeTelemetry('{"sensor_valid":false,"distance_cm":null}').sensor_valid).toBe(false);
});

it("reads the AquaSenseLive USB and BLE packets", () => {
  expect(parseDistance('{"d":45.6,"status":"OK","seq":398}')).toBe(45.6);
  expect(parseDistance('{"d":45.6,"seq":3{"d":46.7,"status":"OK","seq":399}')).toBe(46.7);
  expect(parseDistance('{"d":null,"seq":400}')).toBeNull();
  expect(decodeTelemetry('{"d":48.7}')).toEqual({ distance_cm: 48.7, sensor_valid: true });
  expect(decodeTelemetry('{"d":null}').sensor_valid).toBe(false);
});

it("normalizes the paired a_cm/b_cm and d/d2 telemetry aliases", () => {
  expect(decodeTelemetry('{"a_cm":66.7,"b_cm":20.4}')).toMatchObject({
    distance_1_cm: 66.7,
    distance_2_cm: 20.4,
    distance_cm: 43.55,
    sensor_valid: true,
  });
  expect(decodeTelemetry('{"d":66.7,"d2":20.4}')).toMatchObject({
    distance_1_cm: 66.7,
    distance_2_cm: 20.4,
  });
});

import { getDualSensorDifferenceCm, phLabel, sensorReading } from "../src/utils/channels";

it("measures the difference only when both sensor readings are present", () => {
  expect(getDualSensorDifferenceCm(42, 59)).toBe(17);
  expect(getDualSensorDifferenceCm(42, null)).toBeNull();
});

it("combines equal-height AJ probes, preserves pH and handles failed echoes", () => {
  const cfg = {...DEFAULT_CFG, empty_distance_cm:73, full_distance_cm:44};
  for (const [a,b] of [[50,67],[null,58.5],[58.5,10]]) {
    const packet = decodeTelemetry(JSON.stringify({distance_1_cm:a, distance_2_cm:b, ph:8.2}));
    const row = sensorReading(packet,cfg,"ble");
    expect(row.water_percentage).toBe(50);
    expect(row.ph).toBe(8.2);
  }
  const bad = sensorReading({distance_1_cm:null,distance_2_cm:null,ph:7},cfg,"serial");
  expect(bad.water_percentage).toBeNull();
  expect(bad.ph).toBe(7);
  expect([6.5,7,7.5,null,20].map(phLabel)).toEqual(["Acidic","Neutral","Alkaline","Unavailable","Unavailable"]);
});
