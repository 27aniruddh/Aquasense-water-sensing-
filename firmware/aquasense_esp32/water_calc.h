#pragma once

#include <Arduino.h>
#include <math.h>
#include "config.h"

struct MeasurementResult {
  bool sensorValid;
  const char *sensorStatus;
  float rawDistanceCm;
  float filteredDistanceCm;
  float distance1Cm;
  float distance2Cm;
  float waterHeightCm;
  float waterPercentage;
  float waterVolumeLiters;
  float remainingCapacityLiters;
};

inline float clampFloat(float v, float lo, float hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

inline void getSensorProfileBounds(const char *sensorType, float &ratedMin, float &ratedMax, uint32_t &trigPulseUs, uint32_t &echoTimeoutUs) {
  if (strcmp(sensorType, "HC-SR04") == 0) {
    ratedMin = HC_SR04_MIN_CM;
    ratedMax = HC_SR04_MAX_CM;
    trigPulseUs = 10;
    echoTimeoutUs = 30000UL;   // ~510 cm timeout
  } else {
    // AJ-SR04M waterproof ultrasonic module prefers 15-20 us trigger pulse
    ratedMin = AJ_SR04M_MIN_CM;
    ratedMax = AJ_SR04M_MAX_CM;
    trigPulseUs = 16;
    echoTimeoutUs = 52000UL;   // ~890 cm timeout
  }
}

// Single ultrasonic distance ping in centimetres; returns -1.0f on echo timeout.
inline float measureSingleEchoCm(uint8_t trigPin, uint8_t echoPin, uint32_t trigPulseUs, uint32_t echoTimeoutUs) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(4);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(trigPulseUs);
  digitalWrite(trigPin, LOW);

  unsigned long durationUs = pulseIn(echoPin, HIGH, echoTimeoutUs);
  if (durationUs == 0) {
    return -1.0f;
  }
  // Speed of sound at ~25 C: 0.0343 cm/us (round trip / 2)
  return (static_cast<float>(durationUs) * 0.0343f) * 0.5f;
}

inline void sortFloats(float *arr, int count) {
  for (int i = 0; i < count - 1; ++i) {
    for (int j = i + 1; j < count; ++j) {
      if (arr[j] < arr[i]) {
        float tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
    }
  }
}

struct SensorChannelMeasurement {
  float rawDistanceCm;
  float filteredDistanceCm;
  bool valid;
};

inline SensorChannelMeasurement sampleSensorChannel(
    const AquaConfig &cfg,
    uint8_t trigPin,
    uint8_t echoPin,
    float ratedMin,
    float ratedMax,
    uint32_t trigUs,
    uint32_t timeoutUs
) {
  SensorChannelMeasurement result{-1.0f, -1.0f, false};
  const int count = constrain(static_cast<int>(cfg.medianWindow), 1, 9);
  float allSamples[9];
  float validSamples[9];
  int validCount = 0;
  int rawCount = 0;

  for (int i = 0; i < count; ++i) {
    float d = measureSingleEchoCm(trigPin, echoPin, trigUs, timeoutUs);
    if (d > 0.0f && isfinite(d)) {
      allSamples[rawCount++] = d;
      float effMin = fmaxf(cfg.blindZoneCm, fmaxf(cfg.minMeasurableCm, ratedMin));
      float effMax = fminf(cfg.maxMeasurableCm, ratedMax);
      if (d >= effMin && d <= effMax) {
        validSamples[validCount++] = d;
      }
    }
    if (i + 1 < count) {
      delay(45);
    }
  }

  if (rawCount > 0) {
    sortFloats(allSamples, rawCount);
    result.rawDistanceCm = roundf(allSamples[rawCount / 2] * 100.0f) / 100.0f;
  }
  if (validCount > 0) {
    sortFloats(validSamples, validCount);
    result.filteredDistanceCm = roundf(validSamples[validCount / 2] * 100.0f) / 100.0f;
    result.valid = true;
  }
  return result;
}

// Probe samples are taken sequentially with enough quiet time to reduce acoustic crosstalk.
inline MeasurementResult sampleAndEvaluate(const AquaConfig &cfg) {
  MeasurementResult res{};
  res.sensorStatus = "timeout_no_echo";
  res.rawDistanceCm = -1.0f;
  res.filteredDistanceCm = -1.0f;
  res.distance1Cm = -1.0f;
  res.distance2Cm = -1.0f;

  if (cfg.totalCapacityLiters <= 0.0f || cfg.emptyDistanceCm <= cfg.fullDistanceCm) {
    res.sensorStatus = "calibration_error";
    return res;
  }

  float ratedMin = 20.0f;
  float ratedMax = 800.0f;
  uint32_t trigUs = 16;
  uint32_t timeoutUs = 52000UL;
  getSensorProfileBounds(cfg.sensorType, ratedMin, ratedMax, trigUs, timeoutUs);

  const SensorChannelMeasurement first = sampleSensorChannel(
      cfg, PIN_TRIG, PIN_ECHO, ratedMin, ratedMax, trigUs, timeoutUs);
  delay(60);
  const SensorChannelMeasurement second = sampleSensorChannel(
      cfg, PIN_TRIG_2, PIN_ECHO_2, ratedMin, ratedMax, trigUs, timeoutUs);
  if (first.valid) res.distance1Cm = first.filteredDistanceCm;
  else if (first.rawDistanceCm > 0.0f) res.distance1Cm = first.rawDistanceCm;
  if (second.valid) res.distance2Cm = second.filteredDistanceCm;
  else if (second.rawDistanceCm > 0.0f) res.distance2Cm = second.rawDistanceCm;

  const int validCount = static_cast<int>(first.valid) + static_cast<int>(second.valid);
  if (validCount == 0) {
    if (first.rawDistanceCm > 0.0f || second.rawDistanceCm > 0.0f) {
      const int rawCount =
          static_cast<int>(first.rawDistanceCm > 0.0f) + static_cast<int>(second.rawDistanceCm > 0.0f);
      res.rawDistanceCm =
          ((first.rawDistanceCm > 0.0f ? first.rawDistanceCm : 0.0f) +
           (second.rawDistanceCm > 0.0f ? second.rawDistanceCm : 0.0f)) / rawCount;
      const float effMin = fmaxf(cfg.blindZoneCm, fmaxf(cfg.minMeasurableCm, ratedMin));
      const float effMax = fminf(cfg.maxMeasurableCm, ratedMax);
      const bool belowMin =
          (first.rawDistanceCm > 0.0f && first.rawDistanceCm < effMin) ||
          (second.rawDistanceCm > 0.0f && second.rawDistanceCm < effMin);
      const bool aboveMax =
          (first.rawDistanceCm > effMax) || (second.rawDistanceCm > effMax);
      res.sensorStatus = belowMin
          ? "blind_zone_violation"
          : aboveMax ? "out_of_range" : "timeout_no_echo";
    }
    return res;
  }

  res.sensorValid = true;
  res.sensorStatus = validCount == 2 ? "healthy" : "partial_sensor_failure";
  res.filteredDistanceCm =
      ((first.valid ? first.filteredDistanceCm : 0.0f) +
       (second.valid ? second.filteredDistanceCm : 0.0f)) / validCount;
  res.rawDistanceCm =
      ((first.valid ? first.rawDistanceCm : 0.0f) +
       (second.valid ? second.rawDistanceCm : 0.0f)) / validCount;

  float span = cfg.emptyDistanceCm - cfg.fullDistanceCm;
  float height = clampFloat(cfg.emptyDistanceCm - res.filteredDistanceCm, 0.0f, span);
  float pct = clampFloat(((cfg.emptyDistanceCm - res.filteredDistanceCm) / span) * 100.0f, 0.0f, 100.0f);
  float volume = (pct / 100.0f) * cfg.totalCapacityLiters;
  float remaining = fmaxf(0.0f, cfg.totalCapacityLiters - volume);

  res.waterHeightCm = roundf(height * 100.0f) / 100.0f;
  res.waterPercentage = roundf(pct * 100.0f) / 100.0f;
  res.waterVolumeLiters = roundf(volume * 100.0f) / 100.0f;
  res.remainingCapacityLiters = roundf(remaining * 100.0f) / 100.0f;
  return res;
}

// Build canonical AquaSense telemetry JSON payload (Section 11).
// For invalid readings, distance/height/percentage/volume fields are serialized as JSON null.
inline String buildReadingJson(
    const AquaConfig &cfg,
    const MeasurementResult &m,
    const char *connectionType,
    int wifiRssi,
    bool hasWifi,
    unsigned long uptimeSeconds
) {
  String out = "{";
  out += "\"device_id\":\""; out += cfg.deviceId; out += "\",";
  out += "\"sensor_type\":\""; out += cfg.sensorType; out += "\",";
  out += "\"distance_1_cm\":";
  out += m.distance1Cm > 0.0f ? String(m.distance1Cm, 2) : String("null");
  out += ",\"distance_2_cm\":";
  out += m.distance2Cm > 0.0f ? String(m.distance2Cm, 2) : String("null");
  out += ",";

  if (m.sensorValid) {
    out += "\"distance_cm\":" + String(m.filteredDistanceCm, 2) + ",";
    out += "\"raw_distance_cm\":" + String(m.rawDistanceCm, 2) + ",";
    out += "\"water_height_cm\":" + String(m.waterHeightCm, 2) + ",";
    out += "\"water_percentage\":" + String(m.waterPercentage, 2) + ",";
    out += "\"water_volume_liters\":" + String(m.waterVolumeLiters, 2) + ",";
    out += "\"remaining_capacity_liters\":" + String(m.remainingCapacityLiters, 2) + ",";
  } else {
    out += "\"distance_cm\":null,";
    if (m.rawDistanceCm > 0.0f) {
      out += "\"raw_distance_cm\":" + String(m.rawDistanceCm, 2) + ",";
    } else {
      out += "\"raw_distance_cm\":null,";
    }
    out += "\"water_height_cm\":null,";
    out += "\"water_percentage\":null,";
    out += "\"water_volume_liters\":null,";
    out += "\"remaining_capacity_liters\":null,";
  }

  out += "\"sensor_valid\":"; out += (m.sensorValid ? "true" : "false"); out += ",";
  out += "\"sensor_status\":\""; out += m.sensorStatus; out += "\",";
  out += "\"connection_type\":\""; out += connectionType; out += "\",";
  if (hasWifi) {
    out += "\"wifi_rssi\":" + String(wifiRssi) + ",";
  } else {
    out += "\"wifi_rssi\":null,";
  }
  out += "\"uptime_seconds\":" + String(uptimeSeconds);
  out += "}";
  return out;
}
