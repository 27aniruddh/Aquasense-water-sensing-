#pragma once

// =============================================================================
// AquaSense ESP32 Hardware & Protocol Configuration
// =============================================================================

#define AQUASENSE_FIRMWARE_VERSION "1.0.0"

// Ultrasonic Hardware Pinout (Section 10)
// VCC  -> Verified 5V supply
// GND  -> ESP32 GND
// TRIG -> GPIO 18
// ECHO -> GPIO 19 via 10k / 15k resistor voltage divider (5V -> 3.0V)
static const uint8_t PIN_TRIG = 18;
static const uint8_t PIN_ECHO = 19;
// Optional second ultrasonic probe; its echo also needs a 3.3 V level shifter.
static const uint8_t PIN_TRIG_2 = 25;
static const uint8_t PIN_ECHO_2 = 26;
static const uint8_t PIN_STATUS_LED = 2;   // Built-in DevKit V1 blue LED
static const uint8_t PIN_BOOT_BTN = 0;     // Hold 3s to launch Wi-Fi Setup AP

// Network Ports
static const uint16_t LOCAL_HTTP_PORT = 80;
static const uint16_t LOCAL_WS_PORT = 81;
static const uint16_t DEFAULT_BACKEND_PORT = 8000;

// BLE GATT UUIDs (MUST match frontend/src/utils/bleClient.ts)
#define AQUASENSE_BLE_SERVICE_UUID     "7a100001-9f4c-4c8a-b1a0-5b8e3e91a001"
#define AQUASENSE_BLE_TELEMETRY_UUID   "7a100002-9f4c-4c8a-b1a0-5b8e3e91a001"
#define AQUASENSE_BLE_COMMAND_UUID     "7a100003-9f4c-4c8a-b1a0-5b8e3e91a001"
#define AQUASENSE_BLE_DEVICE_INFO_UUID "7a100004-9f4c-4c8a-b1a0-5b8e3e91a001"

// BLE Packet Framing (fits within 20-byte minimum ATT payload)
static const uint8_t BLE_FRAME_MAGIC = 0xAA;
static const size_t BLE_FRAME_HEADER_SIZE = 4;
static const size_t BLE_FRAME_CHUNK_DATA = 16;   // 4 + 16 = 20 bytes max per GATT notification
static const size_t BLE_RX_BUFFER_MAX = 1024;

// Sensor Profile Defaults
static const float AJ_SR04M_MIN_CM = 20.0f;
static const float AJ_SR04M_MAX_CM = 800.0f;
static const float HC_SR04_MIN_CM = 2.0f;
static const float HC_SR04_MAX_CM = 400.0f;

// Default Tank Configuration (synchronized with backend/app/database.py)
struct AquaConfig {
  char deviceId[40] = "AQUASENSE_001";
  char bleName[40] = "AquaSense-ESP32";
  char mdnsHost[40] = "aquasense";
  char sensorType[16] = "AJ-SR04M";
  char tankShape[16] = "cylindrical";

  char wifiSsid[64] = "";
  char wifiPass[64] = "";
  char backendHost[64] = "";
  uint16_t backendPort = DEFAULT_BACKEND_PORT;
  char deviceToken[96] = "";
  uint32_t blePairPin = 0;  // 0 = open Just Works; non-zero = 6-digit passkey

  float totalCapacityLiters = 1000.0f;
  float emptyDistanceCm = 125.0f;
  float fullDistanceCm = 25.0f;
  float blindZoneCm = 20.0f;
  float minMeasurableCm = 20.0f;
  float maxMeasurableCm = 150.0f;
  uint32_t samplingIntervalMs = 2000;
  uint8_t medianWindow = 5;
};
