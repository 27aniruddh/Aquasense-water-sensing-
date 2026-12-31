/*
 * AquaSense ESP32 Firmware
 * Hardware: ESP32 DevKit V1 / ESP32-WROOM-32 + one or two AJ-SR04M / HC-SR04 probes
 *
 * Wiring (Section 10):
 *   Sensor 1 TRIG/ECHO -> GPIO 18/19
 *   Optional sensor 2 TRIG/ECHO -> GPIO 25/26
 *   Both sensors need verified 5V, common GND, and a voltage divider on each ECHO pin.
 *
 * Serial Monitor: 115200 baud (type HELP for interactive provisioning commands)
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <DNSServer.h>
#include <Preferences.h>

#include "config.h"
#include "water_calc.h"
#include "ble_transport.h"
#include "ws_server.h"

Preferences prefs;
AquaConfig cfg;
WebServer httpServer(LOCAL_HTTP_PORT);
DNSServer dnsServer;
AquaLocalWsServer localWs(LOCAL_WS_PORT);
AquaBackendWsClient backendWs;
AquaBleTransport bleTransport;

MeasurementResult lastReading{};
String lastReadingJson = "{}";

bool apModeActive = false;
unsigned long lastSampleMs = 0;
unsigned long lastWifiAttemptMs = 0;
unsigned long wifiBackoffMs = 3000;
unsigned long lastBackendWsAttemptMs = 0;
unsigned long bootBtnDownMs = 0;
String serialBuffer = "";

// -----------------------------------------------------------------------------
// Lightweight JSON extraction helpers (no external JSON library required)
// -----------------------------------------------------------------------------
bool jsonGetString(const String &json, const char *key, String &outVal) {
  String pattern = String("\"") + key + "\"";
  int keyPos = json.indexOf(pattern);
  if (keyPos < 0) return false;
  int colon = json.indexOf(':', keyPos + pattern.length());
  if (colon < 0) return false;
  int i = colon + 1;
  while (i < static_cast<int>(json.length()) && (json[i] == ' ' || json[i] == '\t')) i++;
  if (i >= static_cast<int>(json.length()) || json[i] != '"') return false;
  int endQuote = json.indexOf('"', i + 1);
  if (endQuote < 0) return false;
  outVal = json.substring(i + 1, endQuote);
  return true;
}

bool jsonGetFloat(const String &json, const char *key, float &outVal) {
  String pattern = String("\"") + key + "\"";
  int keyPos = json.indexOf(pattern);
  if (keyPos < 0) return false;
  int colon = json.indexOf(':', keyPos + pattern.length());
  if (colon < 0) return false;
  int i = colon + 1;
  while (i < static_cast<int>(json.length()) && (json[i] == ' ' || json[i] == '\t')) i++;
  if (i >= static_cast<int>(json.length())) return false;
  if (json.substring(i, i + 4) == "null") return false;
  int end = i;
  while (end < static_cast<int>(json.length()) && (isdigit(json[end]) || json[end] == '.' || json[end] == '-')) {
    end++;
  }
  if (end == i) return false;
  outVal = json.substring(i, end).toFloat();
  return true;
}

// -----------------------------------------------------------------------------
// Persistent Preferences Storage
// -----------------------------------------------------------------------------
void loadConfig() {
  prefs.begin("aquasense", true);
  strlcpy(cfg.deviceId, prefs.getString("deviceId", "AQUASENSE_001").c_str(), sizeof(cfg.deviceId));
  strlcpy(cfg.bleName, prefs.getString("bleName", "AquaSense-ESP32").c_str(), sizeof(cfg.bleName));
  strlcpy(cfg.mdnsHost, prefs.getString("mdnsHost", "aquasense").c_str(), sizeof(cfg.mdnsHost));
  strlcpy(cfg.sensorType, prefs.getString("sensorType", "AJ-SR04M").c_str(), sizeof(cfg.sensorType));
  strlcpy(cfg.tankShape, prefs.getString("tankShape", "cylindrical").c_str(), sizeof(cfg.tankShape));
  strlcpy(cfg.wifiSsid, prefs.getString("wifiSsid", "").c_str(), sizeof(cfg.wifiSsid));
  strlcpy(cfg.wifiPass, prefs.getString("wifiPass", "").c_str(), sizeof(cfg.wifiPass));
  strlcpy(cfg.backendHost, prefs.getString("backendHost", "").c_str(), sizeof(cfg.backendHost));
  cfg.backendPort = prefs.getUShort("backendPort", DEFAULT_BACKEND_PORT);
  strlcpy(cfg.deviceToken, prefs.getString("deviceToken", "").c_str(), sizeof(cfg.deviceToken));
  cfg.blePairPin = prefs.getUInt("blePin", 0);

  cfg.totalCapacityLiters = prefs.getFloat("capLiters", 1000.0f);
  cfg.emptyDistanceCm = prefs.getFloat("emptyCm", 125.0f);
  cfg.fullDistanceCm = prefs.getFloat("fullCm", 25.0f);
  cfg.blindZoneCm = prefs.getFloat("blindCm", 20.0f);
  cfg.minMeasurableCm = prefs.getFloat("minCm", 20.0f);
  cfg.maxMeasurableCm = prefs.getFloat("maxCm", 150.0f);
  cfg.samplingIntervalMs = prefs.getULong("intervalMs", 2000);
  cfg.medianWindow = prefs.getUChar("medianWin", 5);
  prefs.end();
}

void saveConfig() {
  prefs.begin("aquasense", false);
  prefs.putString("deviceId", cfg.deviceId);
  prefs.putString("bleName", cfg.bleName);
  prefs.putString("mdnsHost", cfg.mdnsHost);
  prefs.putString("sensorType", cfg.sensorType);
  prefs.putString("tankShape", cfg.tankShape);
  prefs.putString("wifiSsid", cfg.wifiSsid);
  prefs.putString("wifiPass", cfg.wifiPass);
  prefs.putString("backendHost", cfg.backendHost);
  prefs.putUShort("backendPort", cfg.backendPort);
  prefs.putString("deviceToken", cfg.deviceToken);
  prefs.putUInt("blePin", cfg.blePairPin);

  prefs.putFloat("capLiters", cfg.totalCapacityLiters);
  prefs.putFloat("emptyCm", cfg.emptyDistanceCm);
  prefs.putFloat("fullCm", cfg.fullDistanceCm);
  prefs.putFloat("blindCm", cfg.blindZoneCm);
  prefs.putFloat("minCm", cfg.minMeasurableCm);
  prefs.putFloat("maxCm", cfg.maxMeasurableCm);
  prefs.putULong("intervalMs", cfg.samplingIntervalMs);
  prefs.putUChar("medianWin", cfg.medianWindow);
  prefs.end();
  bleTransport.updateDeviceInfo(cfg);
}

void applyConfigJson(const String &json) {
  String s;
  float f;
  if (jsonGetString(json, "sensor_type", s)) strlcpy(cfg.sensorType, s.c_str(), sizeof(cfg.sensorType));
  if (jsonGetString(json, "tank_shape", s)) strlcpy(cfg.tankShape, s.c_str(), sizeof(cfg.tankShape));
  if (jsonGetString(json, "device_id", s)) strlcpy(cfg.deviceId, s.c_str(), sizeof(cfg.deviceId));
  if (jsonGetFloat(json, "total_capacity_liters", f) && f > 0) cfg.totalCapacityLiters = f;
  if (jsonGetFloat(json, "empty_distance_cm", f) && f > 0) cfg.emptyDistanceCm = f;
  if (jsonGetFloat(json, "full_distance_cm", f) && f > 0) cfg.fullDistanceCm = f;
  if (jsonGetFloat(json, "blind_zone_cm", f) && f >= 0) cfg.blindZoneCm = f;
  if (jsonGetFloat(json, "min_measurable_cm", f) && f > 0) cfg.minMeasurableCm = f;
  if (jsonGetFloat(json, "max_measurable_cm", f) && f > 0) cfg.maxMeasurableCm = f;
  if (jsonGetFloat(json, "sampling_interval_ms", f) && f >= 500) cfg.samplingIntervalMs = static_cast<uint32_t>(f);
  if (jsonGetFloat(json, "median_window", f) && f >= 1) cfg.medianWindow = static_cast<uint8_t>(constrain(static_cast<int>(f), 1, 9));

  // Optional Wi-Fi / Backend provisioning fields (e.g. from BLE setup)
  bool wifiUpdated = false;
  if (jsonGetString(json, "ssid", s) && s.length() > 0) {
    strlcpy(cfg.wifiSsid, s.c_str(), sizeof(cfg.wifiSsid));
    wifiUpdated = true;
  }
  if (jsonGetString(json, "pass", s)) {
    strlcpy(cfg.wifiPass, s.c_str(), sizeof(cfg.wifiPass));
    wifiUpdated = true;
  }
  if (jsonGetString(json, "backend_host", s)) strlcpy(cfg.backendHost, s.c_str(), sizeof(cfg.backendHost));
  if (jsonGetFloat(json, "backend_port", f) && f > 0) cfg.backendPort = static_cast<uint16_t>(f);
  if (jsonGetString(json, "token", s) && s.length() > 0) strlcpy(cfg.deviceToken, s.c_str(), sizeof(cfg.deviceToken));

  saveConfig();
  Serial.println("[CONFIG] Updated and persisted to NVS Preferences.");
  if (wifiUpdated) {
    Serial.println("[WIFI] New credentials saved; reconnecting...");
    apModeActive = false;
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    WiFi.begin(cfg.wifiSsid, cfg.wifiPass);
  }
}

void handleRemoteCommand(const String &rawMsg) {
  Serial.printf("[CMD] Received: %s\n", rawMsg.c_str());
  String typeStr;
  String cmdStr;
  jsonGetString(rawMsg, "type", typeStr);
  jsonGetString(rawMsg, "cmd", cmdStr);

  if (typeStr == "config_sync" || cmdStr == "config_sync" || cmdStr == "set_wifi") {
    applyConfigJson(rawMsg);
  } else if (cmdStr == "calibrate") {
    String action;
    if (jsonGetString(rawMsg, "action", action)) {
      MeasurementResult m = sampleAndEvaluate(cfg);
      if (action == "set_empty" && m.rawDistanceCm > cfg.fullDistanceCm) {
        cfg.emptyDistanceCm = m.rawDistanceCm;
        saveConfig();
      } else if (action == "set_full" && m.rawDistanceCm > cfg.blindZoneCm && m.rawDistanceCm < cfg.emptyDistanceCm) {
        cfg.fullDistanceCm = m.rawDistanceCm;
        saveConfig();
      } else if (action == "reset") {
        cfg.emptyDistanceCm = 125.0f;
        cfg.fullDistanceCm = 25.0f;
        saveConfig();
      }
    }
  } else if (cmdStr == "ping") {
    localWs.broadcast("{\"type\":\"pong\"}");
  }
}

// -----------------------------------------------------------------------------
// Wi-Fi STA + SoftAP Captive Portal Setup
// -----------------------------------------------------------------------------
void startCaptivePortalAP() {
  if (apModeActive) return;
  uint8_t mac[6];
  WiFi.macAddress(mac);
  char apSsid[32];
  snprintf(apSsid, sizeof(apSsid), "AquaSense-Setup-%02X%02X", mac[4], mac[5]);

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(apSsid);
  dnsServer.start(53, "*", WiFi.softAPIP());
  apModeActive = true;
  Serial.printf("[AP] Setup Hotspot active: SSID=%s  URL=http://%s\n", apSsid, WiFi.softAPIP().toString().c_str());
}

void startMdnsIfConnected() {
  if (WiFi.status() == WL_CONNECTED) {
    if (MDNS.begin(cfg.mdnsHost)) {
      MDNS.addService("http", "tcp", LOCAL_HTTP_PORT);
      MDNS.addService("ws", "tcp", LOCAL_WS_PORT);
      Serial.printf("[mDNS] Responder active at http://%s.local\n", cfg.mdnsHost);
    }
  }
}

void sendCorsHeaders() {
  httpServer.sendHeader("Access-Control-Allow-Origin", "*");
  httpServer.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  httpServer.sendHeader("Access-Control-Allow-Headers", "Content-Type, X-Device-Token, Authorization");
}

void setupHttpRoutes() {
  httpServer.on("/", HTTP_GET, []() {
    sendCorsHeaders();
    String html =
      "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
      "<title>AquaSense ESP32 Provisioning</title>"
      "<style>body{font-family:system-ui,sans-serif;background:#0b172a;color:#e2e8f0;padding:24px;max-width:520px;margin:auto;}"
      "input,select{width:100%;padding:10px;margin:6px 0 14px;border-radius:8px;border:1px solid #334155;background:#1e293b;color:#fff;box-sizing:border-box;}"
      "button{width:100%;padding:12px;border:none;border-radius:8px;background:#06b6d4;color:#042f2e;font-weight:700;cursor:pointer;}"
      ".card{background:#111c33;padding:20px;border-radius:14px;border:1px solid #1e293b;}</style></head><body>"
      "<div class='card'><h2>AquaSense ESP32 Setup</h2>"
      "<p>Configure Wi-Fi, FastAPI Backend, and Device Token (stored locally in ESP32 Preferences).</p>"
      "<form method='POST' action='/save'>"
      "<label>Device ID</label><input name='device_id' value='" + String(cfg.deviceId) + "' required>"
      "<label>Wi-Fi SSID</label><input name='ssid' value='" + String(cfg.wifiSsid) + "' required>"
      "<label>Wi-Fi Password</label><input name='pass' type='password' placeholder='Enter Wi-Fi password'>"
      "<label>Sensor Profile</label><select name='sensor_type'>"
      "<option value='AJ-SR04M'" + String(strcmp(cfg.sensorType, "AJ-SR04M") == 0 ? " selected" : "") + ">AJ-SR04M (Waterproof, 20-800 cm)</option>"
      "<option value='HC-SR04'" + String(strcmp(cfg.sensorType, "HC-SR04") == 0 ? " selected" : "") + ">HC-SR04 (Standard, 2-400 cm)</option></select>"
      "<label>FastAPI Backend IP / Host</label><input name='backend_host' value='" + String(cfg.backendHost) + "' placeholder='e.g. 192.168.1.100'>"
      "<label>FastAPI Backend Port</label><input name='backend_port' type='number' value='" + String(cfg.backendPort) + "'>"
      "<label>Device Auth Token</label><input name='token' value='" + String(cfg.deviceToken) + "' placeholder='Paste aq_... token from dashboard'>"
      "<button type='submit'>Save & Connect</button></form></div></body></html>";
    httpServer.send(200, "text/html", html);
  });

  httpServer.on("/save", HTTP_POST, []() {
    if (httpServer.hasArg("device_id")) strlcpy(cfg.deviceId, httpServer.arg("device_id").c_str(), sizeof(cfg.deviceId));
    if (httpServer.hasArg("ssid")) strlcpy(cfg.wifiSsid, httpServer.arg("ssid").c_str(), sizeof(cfg.wifiSsid));
    if (httpServer.hasArg("pass") && httpServer.arg("pass").length() > 0) {
      strlcpy(cfg.wifiPass, httpServer.arg("pass").c_str(), sizeof(cfg.wifiPass));
    }
    if (httpServer.hasArg("sensor_type")) strlcpy(cfg.sensorType, httpServer.arg("sensor_type").c_str(), sizeof(cfg.sensorType));
    if (httpServer.hasArg("backend_host")) strlcpy(cfg.backendHost, httpServer.arg("backend_host").c_str(), sizeof(cfg.backendHost));
    if (httpServer.hasArg("backend_port")) cfg.backendPort = static_cast<uint16_t>(httpServer.arg("backend_port").toInt());
    if (httpServer.hasArg("token") && httpServer.arg("token").length() > 0) {
      strlcpy(cfg.deviceToken, httpServer.arg("token").c_str(), sizeof(cfg.deviceToken));
    }
    saveConfig();
    httpServer.send(200, "text/html", "<h3>Saved! ESP32 is rebooting and connecting to Wi-Fi...</h3>");
    delay(600);
    ESP.restart();
  });

  httpServer.on("/api/status", HTTP_OPTIONS, []() { sendCorsHeaders(); httpServer.send(204); });
  httpServer.on("/api/status", HTTP_GET, []() {
    sendCorsHeaders();
    String statusJson = "{";
    statusJson += "\"device_id\":\""; statusJson += cfg.deviceId; statusJson += "\",";
    statusJson += "\"firmware\":\""; statusJson += AQUASENSE_FIRMWARE_VERSION; statusJson += "\",";
    statusJson += "\"sensor_type\":\""; statusJson += cfg.sensorType; statusJson += "\",";
    statusJson += "\"ip\":\""; statusJson += WiFi.localIP().toString(); statusJson += "\",";
    statusJson += "\"mdns\":\""; statusJson += cfg.mdnsHost; statusJson += ".local\",";
    statusJson += "\"wifi_connected\":"; statusJson += (WiFi.status() == WL_CONNECTED ? "true" : "false"); statusJson += ",";
    statusJson += "\"wifi_rssi\":" + String(WiFi.RSSI()) + ",";
    statusJson += "\"ble_connected\":"; statusJson += (bleTransport.clientConnected ? "true" : "false"); statusJson += ",";
    statusJson += "\"ws_clients\":" + String(localWs.clientCount()) + ",";
    statusJson += "\"uptime_seconds\":" + String(millis() / 1000UL);
    statusJson += "}";
    httpServer.send(200, "application/json", statusJson);
  });

  httpServer.on("/api/reading", HTTP_OPTIONS, []() { sendCorsHeaders(); httpServer.send(204); });
  httpServer.on("/api/reading", HTTP_GET, []() {
    sendCorsHeaders();
    httpServer.send(200, "application/json", lastReadingJson);
  });

  httpServer.on("/api/config", HTTP_OPTIONS, []() { sendCorsHeaders(); httpServer.send(204); });
  httpServer.on("/api/config", HTTP_POST, []() {
    sendCorsHeaders();
    if (!httpServer.hasArg("plain")) {
      httpServer.send(400, "application/json", "{\"error\":\"Missing JSON body\"}");
      return;
    }
    applyConfigJson(httpServer.arg("plain"));
    httpServer.send(200, "application/json", "{\"ok\":true}");
  });

  httpServer.onNotFound([]() {
    if (apModeActive) {
      httpServer.sendHeader("Location", String("http://") + WiFi.softAPIP().toString(), true);
      httpServer.send(302, "text/plain", "");
    } else {
      sendCorsHeaders();
      httpServer.send(404, "application/json", "{\"error\":\"Not found\"}");
    }
  });

  httpServer.begin();
}

// Lightweight HTTP POST fallback using WiFiClient (avoids heavy NetworkClientSecure flash bloat)
void postReadingHttpFallback(const String &jsonPayload) {
  if (WiFi.status() != WL_CONNECTED) return;
  if (strlen(cfg.backendHost) == 0 || strlen(cfg.deviceToken) == 0) return;

  WiFiClient client;
  if (!client.connect(cfg.backendHost, cfg.backendPort, 2500)) {
    Serial.printf("[HTTP] Connect failed to %s:%u\n", cfg.backendHost, cfg.backendPort);
    return;
  }

  String req =
    "POST /api/readings HTTP/1.1\r\n"
    "Host: " + String(cfg.backendHost) + ":" + String(cfg.backendPort) + "\r\n"
    "Content-Type: application/json\r\n"
    "X-Device-Token: " + String(cfg.deviceToken) + "\r\n"
    "Connection: close\r\n"
    "Content-Length: " + String(jsonPayload.length()) + "\r\n\r\n" +
    jsonPayload;
  client.print(req);

  unsigned long start = millis();
  String statusLine = "";
  String body = "";
  bool inBody = false;
  while (client.connected() && millis() - start < 2000) {
    while (client.available()) {
      String line = client.readStringUntil('\n');
      if (!inBody) {
        if (statusLine.length() == 0) statusLine = line;
        if (line == "\r" || line.length() == 0) inBody = true;
      } else {
        body += line;
      }
    }
    if (!client.available()) delay(5);
  }
  client.stop();

  if (statusLine.indexOf("201") >= 0 && body.indexOf("\"config_sync\"") >= 0) {
    int idx = body.indexOf("\"config_sync\"");
    if (idx > 0) applyConfigJson(body.substring(idx));
  }
}

void processSerialCli() {
  while (Serial.available()) {
    char c = static_cast<char>(Serial.read());
    if (c == '\n' || c == '\r') {
      serialBuffer.trim();
      if (serialBuffer.length() > 0) {
        if (serialBuffer == "HELP") {
          Serial.println("Commands: STATUS | AP_MODE | REBOOT | SET_WIFI <ssid>|<pass> | SET_BACKEND <host>|<port> | SET_TOKEN <token> | SET_DEVICE <id> | SET_SENSOR <AJ-SR04M|HC-SR04>");
        } else if (serialBuffer == "STATUS") {
          Serial.printf("Device=%s Sensor=%s WiFi=%s IP=%s Backend=%s:%u BLE=%s\n",
                        cfg.deviceId, cfg.sensorType,
                        WiFi.status() == WL_CONNECTED ? "CONNECTED" : "DISCONNECTED",
                        WiFi.localIP().toString().c_str(),
                        cfg.backendHost, cfg.backendPort,
                        bleTransport.clientConnected ? "CONNECTED" : "ADVERTISING");
        } else if (serialBuffer == "AP_MODE") {
          startCaptivePortalAP();
        } else if (serialBuffer == "REBOOT") {
          ESP.restart();
        } else if (serialBuffer.startsWith("SET_WIFI ")) {
          String args = serialBuffer.substring(9);
          int sep = args.indexOf('|');
          if (sep > 0) {
            strlcpy(cfg.wifiSsid, args.substring(0, sep).c_str(), sizeof(cfg.wifiSsid));
            strlcpy(cfg.wifiPass, args.substring(sep + 1).c_str(), sizeof(cfg.wifiPass));
            saveConfig();
            apModeActive = false;
            WiFi.mode(WIFI_STA);
            WiFi.begin(cfg.wifiSsid, cfg.wifiPass);
            Serial.println("[CLI] Wi-Fi credentials saved.");
          } else {
            Serial.println("Format: SET_WIFI <ssid>|<password>");
          }
        } else if (serialBuffer.startsWith("SET_BACKEND ")) {
          String args = serialBuffer.substring(12);
          int sep = args.indexOf('|');
          if (sep > 0) {
            strlcpy(cfg.backendHost, args.substring(0, sep).c_str(), sizeof(cfg.backendHost));
            cfg.backendPort = static_cast<uint16_t>(args.substring(sep + 1).toInt());
            saveConfig();
            Serial.println("[CLI] Backend host/port saved.");
          } else {
            Serial.println("Format: SET_BACKEND <host>|<port>");
          }
        } else if (serialBuffer.startsWith("SET_TOKEN ")) {
          strlcpy(cfg.deviceToken, serialBuffer.substring(10).c_str(), sizeof(cfg.deviceToken));
          saveConfig();
          Serial.println("[CLI] Device token saved.");
        } else if (serialBuffer.startsWith("SET_DEVICE ")) {
          strlcpy(cfg.deviceId, serialBuffer.substring(11).c_str(), sizeof(cfg.deviceId));
          saveConfig();
          Serial.println("[CLI] Device ID saved.");
        } else if (serialBuffer.startsWith("SET_SENSOR ")) {
          String st = serialBuffer.substring(11);
          strlcpy(cfg.sensorType, st.c_str(), sizeof(cfg.sensorType));
          if (st == "HC-SR04") {
            cfg.blindZoneCm = 2.0f;
            cfg.minMeasurableCm = 2.0f;
          } else {
            cfg.blindZoneCm = 20.0f;
            cfg.minMeasurableCm = 20.0f;
          }
          saveConfig();
          Serial.println("[CLI] Sensor profile saved.");
        }
      }
      serialBuffer = "";
    } else {
      serialBuffer += c;
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== AquaSense ESP32 Firmware v" AQUASENSE_FIRMWARE_VERSION " ===");

  pinMode(PIN_TRIG, OUTPUT);
  digitalWrite(PIN_TRIG, LOW);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_TRIG_2, OUTPUT);
  digitalWrite(PIN_TRIG_2, LOW);
  pinMode(PIN_ECHO_2, INPUT);
  pinMode(PIN_STATUS_LED, OUTPUT);
  pinMode(PIN_BOOT_BTN, INPUT_PULLUP);

  loadConfig();
  Serial.printf("[BOOT] Device=%s Sensor=%s Interval=%lu ms\n",
                cfg.deviceId, cfg.sensorType, (unsigned long)cfg.samplingIntervalMs);
  Serial.println("[BOOT] Type HELP in Serial Monitor for provisioning commands.");

  // Start BLE advertising immediately (works even without Wi-Fi)
  bleTransport.begin(cfg, handleRemoteCommand);

  if (strlen(cfg.wifiSsid) == 0) {
    Serial.println("[WIFI] No SSID stored in Preferences -> launching Setup Hotspot AP.");
    startCaptivePortalAP();
  } else {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(cfg.wifiSsid, cfg.wifiPass);
    Serial.printf("[WIFI] Connecting to %s", cfg.wifiSsid);
    unsigned long start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < 10000) {
      delay(250);
      Serial.print(".");
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
      Serial.printf("[WIFI] Connected! IP=%s RSSI=%d dBm\n",
                    WiFi.localIP().toString().c_str(), WiFi.RSSI());
      startMdnsIfConnected();
    } else {
      Serial.println("[WIFI] Initial connection timed out -> enabling fallback Setup AP while retrying STA.");
      startCaptivePortalAP();
    }
  }

  setupHttpRoutes();
  localWs.begin();
}

void loop() {
  unsigned long now = millis();

  processSerialCli();
  httpServer.handleClient();
  if (apModeActive) {
    dnsServer.processNextRequest();
  }

  // Hold BOOT button for 3 seconds to force Wi-Fi provisioning AP mode
  if (digitalRead(PIN_BOOT_BTN) == LOW) {
    if (bootBtnDownMs == 0) bootBtnDownMs = now;
    if (now - bootBtnDownMs > 3000 && !apModeActive) {
      startCaptivePortalAP();
    }
  } else {
    bootBtnDownMs = 0;
  }

  // Non-blocking Wi-Fi reconnect with exponential backoff
  if (strlen(cfg.wifiSsid) > 0 && WiFi.status() != WL_CONNECTED) {
    if (now - lastWifiAttemptMs >= wifiBackoffMs) {
      lastWifiAttemptMs = now;
      Serial.println("[WIFI] Reconnecting...");
      WiFi.reconnect();
      wifiBackoffMs = min(wifiBackoffMs * 2, 60000UL);
    }
  } else if (WiFi.status() == WL_CONNECTED) {
    wifiBackoffMs = 3000;
    localWs.loop(handleRemoteCommand);

    // Maintain upstream WebSocket link to FastAPI backend when configured
    if (!backendWs.isConnected() && strlen(cfg.backendHost) > 0 && strlen(cfg.deviceToken) > 0) {
      if (now - lastBackendWsAttemptMs >= 5000) {
        lastBackendWsAttemptMs = now;
        if (backendWs.connect(cfg)) {
          Serial.printf("[WS] Connected upstream to %s:%u\n", cfg.backendHost, cfg.backendPort);
        }
      }
    }
    backendWs.poll(handleRemoteCommand);
  }

  // Periodic ultrasonic sampling & telemetry dispatch
  if (now - lastSampleMs >= cfg.samplingIntervalMs) {
    lastSampleMs = now;
    lastReading = sampleAndEvaluate(cfg);
    bool wifiOk = (WiFi.status() == WL_CONNECTED);
    unsigned long uptimeSec = now / 1000UL;

    // Blink status LED briefly on valid measurement
    digitalWrite(PIN_STATUS_LED, lastReading.sensorValid ? HIGH : LOW);

    // 1. Dispatch over Wi-Fi (Local Direct WS + Backend WS / HTTP Fallback)
    if (wifiOk) {
      lastReadingJson = buildReadingJson(cfg, lastReading, "wifi", WiFi.RSSI(), true, uptimeSec);
      localWs.broadcast(lastReadingJson);

      if (backendWs.isConnected()) {
        if (!backendWs.sendJson(lastReadingJson)) {
          postReadingHttpFallback(lastReadingJson);
        }
      } else {
        postReadingHttpFallback(lastReadingJson);
      }
    } else {
      lastReadingJson = buildReadingJson(cfg, lastReading, "ble", 0, false, uptimeSec);
    }

    // 2. Dispatch over Bluetooth Low Energy if subscribed
    if (bleTransport.clientConnected) {
      String bleJson = buildReadingJson(cfg, lastReading, "ble", wifiOk ? WiFi.RSSI() : 0, wifiOk, uptimeSec);
      bleTransport.sendTelemetry(bleJson);
    }

    Serial.println(lastReadingJson);
    digitalWrite(PIN_STATUS_LED, LOW);
  }
}
