#include <Arduino.h>
// ESP32 Dev Module
// Two AJ-SR04M ultrasonic sensors for a single tank
// One ADIY pH sensor
// Serial Monitor: 115200 baud
// Bluetooth via NimBLE-Arduino 2.x

// Sensor 1: TRIG -> GPIO 18, ECHO -> GPIO 19
// Sensor 2: TRIG -> GPIO 25, ECHO -> GPIO 26
// Both ultrasonic VCC -> 5V, GND -> GND
// Each ECHO -> 10k resistor -> GPIO -> 15k resistor -> GND

// ADIY 9V pH module:
// OUTPUT+ -> GPIO 34
// OUTPUT- -> ESP32 GND
// INPUT -> Separate 9V supply for the 9V model
// Never connect 9V directly to ESP32 GPIO.

#define TRIG1 18
#define ECHO1 19

#define TRIG2 25
#define ECHO2 26

#define PH_PIN 34

// Nominal ADIY calibration values.
// Replace with actual calibrated voltages for accurate pH.

float voltagePH4 = 1.50;
float voltagePH7 = 2.00;
float voltagePH9 = 2.50;

float readDistance(int trigPin, int echoPin);
float readPHVoltage();
float calculatePH(float voltage);
void printDistance(float distance);
void setup();
void loop();
float readDistance(int trigPin, int echoPin) {

  digitalWrite(trigPin, LOW);
  delayMicroseconds(5);

  digitalWrite(trigPin, HIGH);
  delayMicroseconds(20);

  digitalWrite(trigPin, LOW);

  unsigned long duration =
    pulseIn(echoPin, HIGH, 55000UL);

  if (duration == 0) {
    return -1;
  }

  float distance = duration * 0.0343 / 2.0;

  if (distance < 20.0) {
    return -2;
  }

  // Reject previously observed false 604 cm readings.
  // Also excludes genuine readings between 600 and 610 cm.
  if (distance >= 600 && distance <= 610) {
    return -3;
  }

  if (distance > 800) {
    return -1;
  }

  return distance;
}

float readPHVoltage() {

  int samples[31];

  for (int i = 0; i < 31; i++) {
    samples[i] = analogReadMilliVolts(PH_PIN);
    delay(5);
  }

  // Sort readings to remove voltage fluctuations.

  for (int i = 0; i < 30; i++) {
    for (int j = i + 1; j < 31; j++) {

      if (samples[i] > samples[j]) {

        int temp = samples[i];
        samples[i] = samples[j];
        samples[j] = temp;
      }
    }
  }

  return samples[15] / 1000.0;
}

float calculatePH(float voltage) {

  if (voltage < 0.5 || voltage > 3.0) {
    return -1;
  }

  float ph;

  if (voltage < voltagePH7) {

    ph = 7.0 +
         (voltage - voltagePH7) *
         (3.0 / (voltagePH7 - voltagePH4));

  } else {

    ph = 7.0 +
         (voltage - voltagePH7) *
         (2.0 / (voltagePH9 - voltagePH7));
  }

  if (ph < 0 || ph > 14) {
    return -1;
  }

  return ph;
}

void printDistance(float distance) {

  if (distance == -2) {
    Serial.print("Blind Zone");
  }

  else if (distance <= 0) {
    Serial.print("No valid echo");
  }

  else {
    Serial.print(distance, 2);
    Serial.print(" cm");
  }
}

#include <NimBLEDevice.h>
NimBLECharacteristic *compactStream, *mainStream;
void startSensorsBLE() {
  NimBLEDevice::init("AquaSense-ESP32");
  auto server = NimBLEDevice::createServer();
  server->advertiseOnDisconnect(true);
  auto service = server->createService("7a100001-9f4c-4c8a-b1a0-5b8e3e91a001");
  auto flags = NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY;
  mainStream = service->createCharacteristic("7a100002-9f4c-4c8a-b1a0-5b8e3e91a001", flags);
  compactStream = service->createCharacteristic("7a100004-9f4c-4c8a-b1a0-5b8e3e91a001", flags);
  mainStream->setValue("[]");
  compactStream->setValue("[]");
  service->start();
  auto ad = NimBLEDevice::getAdvertising();
  ad->addServiceUUID(service->getUUID());
  ad->enableScanResponse(true);
  ad->setName("AquaSense-ESP32");
  ad->start();
}
void setup() {
  startSensorsBLE();

  Serial.begin(115200);

  pinMode(TRIG1, OUTPUT);
  pinMode(ECHO1, INPUT);

  pinMode(TRIG2, OUTPUT);
  pinMode(ECHO2, INPUT);

  pinMode(PH_PIN, INPUT);

  digitalWrite(TRIG1, LOW);
  digitalWrite(TRIG2, LOW);

  analogReadResolution(12);
  analogSetPinAttenuation(PH_PIN, ADC_11db);

  delay(1000);
}

void loop() {

  // Sensor 1

  float distance1 = readDistance(TRIG1, ECHO1);

  // Avoid ultrasonic interference in the same tank.

  delay(200);

  // Sensor 2

  float distance2 = readDistance(TRIG2, ECHO2);

  delay(200);

  // pH probe

  float voltage = readPHVoltage();
  float ph = calculatePH(voltage);

  // One complete measurement per notification, even at the minimum BLE MTU.
  char packet[24];
  snprintf(packet, sizeof(packet), "[%d,%d,%d]",
    distance1 > 0 ? (int)roundf(distance1*10) : -1,
    distance2 > 0 ? (int)roundf(distance2*10) : -1,
    ph >= 0 ? (int)roundf(ph*100) : -1);
  for (auto stream : {compactStream, mainStream}) {
    stream->setValue((uint8_t*)packet, strlen(packet));
    stream->notify();
  }

  Serial.print("Sensor 1: ");
  printDistance(distance1);

  Serial.print(" | Sensor 2: ");
  printDistance(distance2);

  Serial.print(" | Probe Voltage: ");
  Serial.print(voltage, 3);
  Serial.print(" V");

  Serial.print(" | pH (Estimated): ");

  if (ph < 0) {

    Serial.print("Invalid Signal");

  } else {

    Serial.print(ph, 2);

    if (ph < 6.9) {
      Serial.print(" (Acidic)");
    }

    else if (ph > 7.1) {
      Serial.print(" (Basic)");
    }

    else {
      Serial.print(" (Near Neutral)");
    }
  }

  Serial.println();

  delay(500);
}
