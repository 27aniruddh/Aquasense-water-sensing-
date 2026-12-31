#pragma once

#include <Arduino.h>
#include <esp_arduino_version.h>
#include "config.h"

#if defined(ESP_ARDUINO_VERSION) && ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(4, 0, 0)
  #define AQUASENSE_BLE_V4 1
  #include <BLE.h>
#else
  #define AQUASENSE_BLE_V4 0
  #include <BLEDevice.h>
  #include <BLEServer.h>
  #include <BLEUtils.h>
  #include <BLE2902.h>
#endif

typedef void (*BleCommandCallback)(const String &jsonCmd);

class AquaBleTransport {
public:
  bool clientConnected = false;

  void begin(const AquaConfig &cfg, BleCommandCallback onCommand) {
    _cmdCallback = onCommand;
    _deviceInfoJson = buildDeviceInfoJson(cfg);

#if AQUASENSE_BLE_V4
    BTStatus initStatus = BLE.begin(cfg.bleName);
    if (!initStatus) {
      Serial.printf("[BLE] Init failed: %s\n", initStatus.toString());
      return;
    }

    if (cfg.blePairPin > 0) {
      BLESecurity sec = BLE.getSecurity();
      sec.setPassKey(cfg.blePairPin);
    }

    _server = BLE.createServer();
    if (!_server) return;

    _server.onConnect([this](BLEServer, const BLEConnInfo &conn) {
      this->clientConnected = true;
      Serial.printf("[BLE] Client connected: %s (MTU %d)\n", conn.getAddress().toString().c_str(), conn.getMTU());
    });
    _server.onDisconnect([this](BLEServer, const BLEConnInfo &, uint8_t reason) {
      this->clientConnected = false;
      this->_rxInProgress = false;
      Serial.printf("[BLE] Client disconnected (0x%02X); restarting advertising.\n", reason);
      BLE.startAdvertising();
    });

    BLEService svc = _server.createService(BLEUUID(AQUASENSE_BLE_SERVICE_UUID));
    if (!svc) return;

    _telemetryChr = svc.createCharacteristic(
      BLEUUID(AQUASENSE_BLE_TELEMETRY_UUID),
      BLEProperty::Read | BLEProperty::Notify,
      BLEPermission::ReadOpen
    );
    _commandChr = svc.createCharacteristic(
      BLEUUID(AQUASENSE_BLE_COMMAND_UUID),
      BLEProperty::Write | BLEProperty::WriteNR,
      BLEPermission::WriteOpen
    );
    _infoChr = svc.createCharacteristic(
      BLEUUID(AQUASENSE_BLE_DEVICE_INFO_UUID),
      BLEProperty::Read,
      BLEPermission::ReadOpen
    );

    _infoChr.setValue(_deviceInfoJson);
    _commandChr.onWrite([this](BLECharacteristic &chr, const BLEConnInfo &) {
      size_t len = 0;
      const uint8_t *raw = chr.getValue(&len);
      if (raw && len > 0) {
        this->handleIncomingBytes(raw, len);
      }
    });

    _server.start();
    BLEAdvertising adv = BLE.getAdvertising();
    adv.addServiceUUID(BLEUUID(AQUASENSE_BLE_SERVICE_UUID));
    adv.setName(cfg.bleName);
    adv.setScanResponse(true);
    adv.start();
#else
    BLEDevice::init(cfg.bleName);
    _server = BLEDevice::createServer();
    _server->setCallbacks(new LegacyServerCallbacks(this));
    BLEService *svc = _server->createService(AQUASENSE_BLE_SERVICE_UUID);

    _telemetryChr = svc->createCharacteristic(
      AQUASENSE_BLE_TELEMETRY_UUID,
      BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY
    );
    _telemetryChr->addDescriptor(new BLE2902());

    _commandChr = svc->createCharacteristic(
      AQUASENSE_BLE_COMMAND_UUID,
      BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR
    );
    _commandChr->setCallbacks(new LegacyWriteCallbacks(this));

    _infoChr = svc->createCharacteristic(
      AQUASENSE_BLE_DEVICE_INFO_UUID,
      BLECharacteristic::PROPERTY_READ
    );
    _infoChr->setValue(_deviceInfoJson.c_str());

    svc->start();
    BLEAdvertising *adv = BLEDevice::getAdvertising();
    adv->addServiceUUID(AQUASENSE_BLE_SERVICE_UUID);
    adv->setScanResponse(true);
    BLEDevice::startAdvertising();
#endif

    _started = true;
    Serial.printf("[BLE] Advertising as \"%s\" (Service %s)\n", cfg.bleName, AQUASENSE_BLE_SERVICE_UUID);
  }

  void updateDeviceInfo(const AquaConfig &cfg) {
    _deviceInfoJson = buildDeviceInfoJson(cfg);
    if (!_started) return;
#if AQUASENSE_BLE_V4
    if (_infoChr) _infoChr.setValue(_deviceInfoJson);
#else
    if (_infoChr) _infoChr->setValue(_deviceInfoJson.c_str());
#endif
  }

  // Transmit arbitrary JSON payload reliably using 20-byte framed chunks:
  // [0xAA, msgId, chunkIndex, totalChunks, ...up to 16 UTF-8 bytes]
  bool sendTelemetry(const String &jsonPayload) {
    if (!_started || !clientConnected) return false;
#if AQUASENSE_BLE_V4
    if (!_telemetryChr || _telemetryChr.getSubscribedCount() == 0) return false;
#endif
    const uint8_t *bytes = reinterpret_cast<const uint8_t *>(jsonPayload.c_str());
    const size_t totalLen = jsonPayload.length();
    if (totalLen == 0) return false;

    const uint8_t totalChunks = static_cast<uint8_t>((totalLen + BLE_FRAME_CHUNK_DATA - 1) / BLE_FRAME_CHUNK_DATA);
    const uint8_t msgId = ++_txMsgId;
    uint8_t packet[BLE_FRAME_HEADER_SIZE + BLE_FRAME_CHUNK_DATA];

    for (uint8_t idx = 0; idx < totalChunks; ++idx) {
      size_t offset = static_cast<size_t>(idx) * BLE_FRAME_CHUNK_DATA;
      size_t chunkLen = min(BLE_FRAME_CHUNK_DATA, totalLen - offset);

      packet[0] = BLE_FRAME_MAGIC;
      packet[1] = msgId;
      packet[2] = idx;
      packet[3] = totalChunks;
      memcpy(packet + BLE_FRAME_HEADER_SIZE, bytes + offset, chunkLen);

#if AQUASENSE_BLE_V4
      _telemetryChr.notify(packet, BLE_FRAME_HEADER_SIZE + chunkLen);
#else
      _telemetryChr->setValue(packet, BLE_FRAME_HEADER_SIZE + chunkLen);
      _telemetryChr->notify();
#endif
      delay(6);  // Allow BLE controller TX queue to pace notifications cleanly
    }
    return true;
  }

  void handleIncomingBytes(const uint8_t *data, size_t len) {
    if (len == 0) return;

    // Framed chunked packet
    if (data[0] == BLE_FRAME_MAGIC && len >= BLE_FRAME_HEADER_SIZE) {
      uint8_t msgId = data[1];
      uint8_t chunkIdx = data[2];
      uint8_t totalChunks = data[3];
      size_t payloadLen = len - BLE_FRAME_HEADER_SIZE;

      if (totalChunks == 0 || chunkIdx >= totalChunks) return;
      if (chunkIdx == 0 || !_rxInProgress || msgId != _rxMsgId) {
        _rxBuffer = "";
        _rxMsgId = msgId;
        _rxExpectedIdx = 0;
        _rxTotalChunks = totalChunks;
        _rxInProgress = true;
      }
      if (chunkIdx != _rxExpectedIdx) {
        _rxInProgress = false;
        return;
      }
      if (_rxBuffer.length() + payloadLen <= BLE_RX_BUFFER_MAX) {
        for (size_t i = 0; i < payloadLen; ++i) {
          _rxBuffer += static_cast<char>(data[BLE_FRAME_HEADER_SIZE + i]);
        }
      }
      _rxExpectedIdx++;
      if (_rxExpectedIdx >= _rxTotalChunks) {
        String completed = _rxBuffer;
        _rxInProgress = false;
        _rxBuffer = "";
        if (_cmdCallback) _cmdCallback(completed);
      }
      return;
    }

    // Fallback: single unframed JSON packet
    String single;
    single.reserve(len);
    for (size_t i = 0; i < len; ++i) {
      single += static_cast<char>(data[i]);
    }
    if (_cmdCallback) _cmdCallback(single);
  }

private:
  bool _started = false;
  uint8_t _txMsgId = 0;
  bool _rxInProgress = false;
  uint8_t _rxMsgId = 0;
  uint8_t _rxExpectedIdx = 0;
  uint8_t _rxTotalChunks = 0;
  String _rxBuffer;
  String _deviceInfoJson;
  BleCommandCallback _cmdCallback = nullptr;

#if AQUASENSE_BLE_V4
  BLEServer _server;
  BLECharacteristic _telemetryChr;
  BLECharacteristic _commandChr;
  BLECharacteristic _infoChr;
#else
  BLEServer *_server = nullptr;
  BLECharacteristic *_telemetryChr = nullptr;
  BLECharacteristic *_commandChr = nullptr;
  BLECharacteristic *_infoChr = nullptr;

  class LegacyServerCallbacks : public BLEServerCallbacks {
  public:
    explicit LegacyServerCallbacks(AquaBleTransport *owner) : _owner(owner) {}
    void onConnect(BLEServer *) override { _owner->clientConnected = true; }
    void onDisconnect(BLEServer *) override {
      _owner->clientConnected = false;
      BLEDevice::startAdvertising();
    }
  private:
    AquaBleTransport *_owner;
  };

  class LegacyWriteCallbacks : public BLECharacteristicCallbacks {
  public:
    explicit LegacyWriteCallbacks(AquaBleTransport *owner) : _owner(owner) {}
    void onWrite(BLECharacteristic *chr) override {
      String val = chr->getValue().c_str();
      if (val.length() > 0) {
        _owner->handleIncomingBytes(reinterpret_cast<const uint8_t *>(val.c_str()), val.length());
      }
    }
  private:
    AquaBleTransport *_owner;
  };
#endif

  static String buildDeviceInfoJson(const AquaConfig &cfg) {
    String info = "{\"device_id\":\"";
    info += cfg.deviceId;
    info += "\",\"sensor_type\":\"";
    info += cfg.sensorType;
    info += "\",\"fw\":\"";
    info += AQUASENSE_FIRMWARE_VERSION;
    info += "\"}";
    return info;
  }
};
