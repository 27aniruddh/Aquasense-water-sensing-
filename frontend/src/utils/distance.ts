export function parseDistance(line: string): number | null | undefined {
  const text = line.trim();
  if (text.includes("{")) {
    const packet = decodeTelemetry(text.slice(text.lastIndexOf("{")));
    return packet?.distance_cm;
  }
  if (/^(?:\[SENSOR\]\s*INVALID|no echo|timeout)\b/i.test(text)) return null;
  const match = /^(?:\[SENSOR\]\s*)?(?:(?:water\s+)?dist(?:ance)?(?:_cm)?\s*[:=]\s*)?(\d+(?:\.\d+)?)\s*(?:cm\b|$)/i.exec(text);
  return match ? Number(match[1]) : undefined;
}

// Ignore unrelated notifications such as command acknowledgements.
export function decodeTelemetry(text: string) {
  const line = /^A:\s*(--|[\d.]+ cm)\s*\|\s*B:\s*(--|[\d.]+ cm)\s*\|\s*pH(?: \(est\.\))?:\s*(--|[\d.]+)$/i.exec(text.trim());
  if (line) {
    const [a,b,p] = line.slice(1).map(v => Number(v.replace(/ cm$/i, "")));
    return trio(a,b,p);
  }
  try {
    const data = JSON.parse(text);
    if (Array.isArray(data)) {
      if (data.length !== 3 || !data.every(Number.isInteger)) return;
      return trio(data[0] / 10, data[1] / 10, data[2] / 100);
    }
    if (data && typeof data === "object") {
      if ("a_cm" in data || "b_cm" in data || "d2" in data) {
        const valid = (value: unknown) => {
          const number = typeof value === "string" && value.trim() ? Number(value) : value;
          return typeof number === "number" && Number.isFinite(number) && number >= 0 && number <= 2000
            ? number
            : null;
        };
        const distance1 = valid(data.distance_1_cm ?? data.a_cm ?? data.d ?? data.distance_cm);
        const distance2 = valid(data.distance_2_cm ?? data.b_cm ?? data.d2);
        const distance = valid(data.distance_cm) ??
          (distance1 !== null && distance2 !== null
            ? (distance1 + distance2) / 2
            : distance1 ?? distance2);
        return {
          ...data,
          distance_1_cm: distance1,
          distance_2_cm: distance2,
          distance_cm: distance,
          ph: typeof data.ph === "number" && Number.isFinite(data.ph) && data.ph >= 0 && data.ph <= 14
            ? data.ph
            : null,
          ph_mv: typeof data.ph_mv === "number" && Number.isFinite(data.ph_mv) && data.ph_mv >= 0 && data.ph_mv <= 3300
            ? data.ph_mv
            : null,
          sensor_valid: data.sensor_valid ?? (distance1 !== null || distance2 !== null),
        };
      }
      if ("distance_1_cm" in data || "distance_2_cm" in data || "ph" in data || "ph_mv" in data) {
        const valid = (v: unknown, max: number) =>
          typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null;
        return {
          ...data,
          distance_1_cm: valid(data.distance_1_cm, 2000),
          distance_2_cm: valid(data.distance_2_cm, 2000),
          distance_cm: valid(data.distance_cm ?? data.d, 2000),
          ph: valid(data.ph, 14), ph_mv: valid(data.ph_mv, 3300)
        };
      }
      if ("d" in data && !("distance_cm" in data)) {
        if (data.d !== null && !Number.isFinite(data.d)) return;
        return { distance_cm: data.d, sensor_valid: data.d > 0 };
      }
      const distance = data.raw_distance_cm ?? data.distance_cm ?? data.distanceCm ?? data.distance ?? data.dist ?? data.d;
      if (distance === undefined && !("distance_cm" in data || "raw_distance_cm" in data || data.sensor_valid === false)) return;
      const cm = typeof distance === "string" ? parseDistance(distance) : distance;
      if (cm != null && typeof cm !== "number") return;
      if (data.raw_distance_cm != null) data.raw_distance_cm = cm ?? null;
      data.distance_cm = cm ?? null;
      return data;
    }
  } catch {
    // Arduino sketches also emit plain distance lines.
  }
  if (text.includes("{")) return;
  const cm = parseDistance(text);
  if (cm !== undefined) return { distance_cm: cm, sensor_valid: cm !== null && cm > 0 };
}

function trio(a: number, b: number, p: number) {
  const distance_1_cm = a >= 20 && a <= 800 ? a : null;
  const distance_2_cm = b >= 20 && b <= 800 ? b : null;
  const both = distance_1_cm !== null && distance_2_cm !== null;
  const distance_cm = both ? (a + b) / 2 : distance_1_cm ?? distance_2_cm;
  return {
    distance_1_cm, distance_2_cm, distance_cm,
    ph: p >= 0 && p <= 14 ? p : null,
    sensor_valid: distance_cm !== null,
    sensor_status: both ? "healthy" : distance_cm !== null ? "partial_sensor_failure" : "timeout_no_echo",
  };
}
