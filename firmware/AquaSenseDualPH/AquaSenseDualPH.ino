// ESP32 Dev Module, NimBLE-Arduino 2.x. USB serial + Bluetooth notifications.
#include <NimBLEDevice.h>
#include <math.h>
constexpr int TRIG[] = {18, 25}, ECHO[] = {19, 26};
constexpr int PH_PIN = 34;
// Replace both zeros with measured ADC millivolts from your conditioned pH board.
constexpr float MV_AT_PH7 = 0;
constexpr float MV_AT_PH4 = 0;
constexpr char SERVICE[] = "7a100001-9f4c-4c8a-b1a0-5b8e3e91a001";
constexpr char CHARACTERISTIC[] = "7a100002-9f4c-4c8a-b1a0-5b8e3e91a001";
NimBLECharacteristic *streamOut;
NimBLEServer *server;
uint8_t seq = 0;

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 2; ++i) {
    pinMode(TRIG[i], OUTPUT);
    digitalWrite(TRIG[i], LOW);
    pinMode(ECHO[i], INPUT);
  }
  pinMode(PH_PIN, INPUT);
  NimBLEDevice::init("AquaSense-DualPH");
  server = NimBLEDevice::createServer();
  server->advertiseOnDisconnect(true);
  auto *service = server->createService(SERVICE);
  streamOut = service->createCharacteristic(CHARACTERISTIC, NIMBLE_PROPERTY::NOTIFY);
  service->start();
  auto *adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE);
  adv->enableScanResponse(true);
  adv->setName("AquaSense-DualPH");
  adv->start();
}

float ping(int i) {
  digitalWrite(TRIG[i], HIGH);
  delayMicroseconds(20);
  digitalWrite(TRIG[i], LOW);
  unsigned long us = pulseIn(ECHO[i], HIGH, 52000UL);
  delay(100); // Let the previous echo decay before firing the other probe.
  return us ? us * 0.01715f : NAN;
}

String numberOrNull(float n) {
  return isfinite(n) ? String(n, 2) : String("null");
}

void loop() {
  float a = ping(0);
  float b = ping(1);
  uint32_t sum = 0;
  for (int i = 0; i < 16; ++i) {
    sum += analogReadMilliVolts(PH_PIN);
    delay(5);
  }
  float mv = sum / 16.0f;
  float ph = NAN;
  if (MV_AT_PH7 > 0 && MV_AT_PH4 > 0 && fabsf(MV_AT_PH7 - MV_AT_PH4) > 1 && mv > 0 && mv < 3100) {
    ph = 7 + (mv - MV_AT_PH7) * 3 / (MV_AT_PH7 - MV_AT_PH4);
    if (ph < 0 || ph > 14) ph = NAN;
  }
  String json = "{\"distance_1_cm\":" + numberOrNull(a) + ",\"distance_2_cm\":" + numberOrNull(b)
      + ",\"ph\":" + numberOrNull(ph) + ",\"ph_mv\":" + numberOrNull(mv) + "}";
  Serial.println(json);
  if (server->getConnectedCount()) {
    uint8_t count = (json.length() + 15) / 16;
    ++seq;
    for (uint8_t i = 0; i < count; ++i) {
      uint8_t bytes[20] = {0xaa, seq, i, count};
      size_t n = json.length() - i * 16;
      if (n > 16) n = 16;
      memcpy(bytes + 4, json.c_str() + i * 16, n);
      streamOut->setValue(bytes, n + 4);
      streamOut->notify();
      delay(15);
    }
  }
  delay(650);
}
