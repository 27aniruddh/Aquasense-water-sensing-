#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <SHA1Builder.h>
#include "config.h"

// Minimal self-contained Base64 encoder for RFC 6455 WebSocket handshake
inline String aquaBase64Encode(const uint8_t *data, size_t len) {
  static const char tbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  String out;
  out.reserve(((len + 2) / 3) * 4);
  for (size_t i = 0; i < len; i += 3) {
    uint32_t b0 = data[i];
    uint32_t b1 = (i + 1 < len) ? data[i + 1] : 0;
    uint32_t b2 = (i + 2 < len) ? data[i + 2] : 0;
    uint32_t triple = (b0 << 16) | (b1 << 8) | b2;
    out += tbl[(triple >> 18) & 0x3F];
    out += tbl[(triple >> 12) & 0x3F];
    out += (i + 1 < len) ? tbl[(triple >> 6) & 0x3F] : '=';
    out += (i + 2 < len) ? tbl[triple & 0x3F] : '=';
  }
  return out;
}

inline String computeWebSocketAcceptKey(const String &clientKey) {
  String combined = clientKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
  SHA1Builder sha1;
  sha1.begin();
  sha1.add(reinterpret_cast<const uint8_t *>(combined.c_str()), combined.length());
  sha1.calculate();
  uint8_t digest[20];
  sha1.getBytes(digest);
  return aquaBase64Encode(digest, 20);
}

inline bool writeWsTextFrame(WiFiClient &client, const String &text, bool maskPayload) {
  if (!client.connected()) return false;
  const size_t len = text.length();
  uint8_t header[10];
  size_t hlen = 0;
  header[0] = 0x81;  // FIN + text opcode

  if (len <= 125) {
    header[1] = static_cast<uint8_t>(len) | (maskPayload ? 0x80 : 0x00);
    hlen = 2;
  } else if (len <= 65535) {
    header[1] = 126 | (maskPayload ? 0x80 : 0x00);
    header[2] = static_cast<uint8_t>((len >> 8) & 0xFF);
    header[3] = static_cast<uint8_t>(len & 0xFF);
    hlen = 4;
  } else {
    return false;
  }

  uint8_t mask[4] = {0, 0, 0, 0};
  if (maskPayload) {
    uint32_t r = esp_random();
    mask[0] = r & 0xFF;
    mask[1] = (r >> 8) & 0xFF;
    mask[2] = (r >> 16) & 0xFF;
    mask[3] = (r >> 24) & 0xFF;
    memcpy(header + hlen, mask, 4);
    hlen += 4;
  }

  if (client.write(header, hlen) != hlen) return false;

  if (!maskPayload) {
    return client.write(reinterpret_cast<const uint8_t *>(text.c_str()), len) == len;
  }

  // Send masked payload in small stack chunks
  const uint8_t *raw = reinterpret_cast<const uint8_t *>(text.c_str());
  uint8_t buf[128];
  size_t sent = 0;
  while (sent < len) {
    size_t n = min(sizeof(buf), len - sent);
    for (size_t i = 0; i < n; ++i) {
      buf[i] = raw[sent + i] ^ mask[(sent + i) & 3];
    }
    if (client.write(buf, n) != n) return false;
    sent += n;
  }
  return true;
}

inline bool readWsTextFrame(WiFiClient &client, String &outText, bool expectMasked) {
  if (!client.connected() || client.available() < 2) return false;
  uint8_t b0 = client.read();
  uint8_t b1 = client.read();
  uint8_t opcode = b0 & 0x0F;
  bool masked = (b1 & 0x80) != 0;
  uint64_t payloadLen = b1 & 0x7F;

  if (payloadLen == 126) {
    while (client.available() < 2) delay(1);
    payloadLen = (static_cast<uint64_t>(client.read()) << 8) | client.read();
  } else if (payloadLen == 127) {
    return false;  // Ignore oversized frames on MCU
  }

  if (payloadLen > 2048) return false;

  uint8_t mask[4] = {0, 0, 0, 0};
  if (masked) {
    unsigned long waitStart = millis();
    while (client.available() < 4 && millis() - waitStart < 100) delay(1);
    if (client.available() < 4) return false;
    client.readBytes(mask, 4);
  } else if (expectMasked) {
    return false;
  }

  outText = "";
  outText.reserve(static_cast<unsigned int>(payloadLen));
  unsigned long waitStart = millis();
  size_t remaining = static_cast<size_t>(payloadLen);
  size_t idx = 0;
  while (remaining > 0 && millis() - waitStart < 250) {
    if (client.available() > 0) {
      uint8_t ch = client.read();
      if (masked) ch ^= mask[idx & 3];
      outText += static_cast<char>(ch);
      idx++;
      remaining--;
    } else {
      delay(1);
    }
  }

  if (opcode == 0x08) {
    client.stop();
    return false;
  }
  if (opcode == 0x09) {
    // Reply to Ping with Pong
    uint8_t pong[2] = {0x8A, 0x00};
    client.write(pong, 2);
    return false;
  }
  return opcode == 0x01 && remaining == 0;
}

typedef void (*WsTextHandler)(const String &msg);

// Local ESP32 WebSocket server (port 81) for direct browser connection mode
class AquaLocalWsServer {
public:
  AquaLocalWsServer(uint16_t port = LOCAL_WS_PORT) : _server(port) {}

  void begin() {
    _server.begin();
  }

  void loop(WsTextHandler onMessage) {
    if (_server.hasClient()) {
      WiFiClient incoming = _server.accept();
      if (incoming) {
        if (performHandshake(incoming)) {
          assignSlot(incoming);
        } else {
          incoming.stop();
        }
      }
    }

    for (int i = 0; i < MAX_CLIENTS; ++i) {
      if (_clients[i] && _clients[i].connected()) {
        String msg;
        if (readWsTextFrame(_clients[i], msg, true)) {
          if (onMessage) onMessage(msg);
        }
      } else if (_clients[i]) {
        _clients[i].stop();
      }
    }
  }

  void broadcast(const String &jsonText) {
    for (int i = 0; i < MAX_CLIENTS; ++i) {
      if (_clients[i] && _clients[i].connected()) {
        writeWsTextFrame(_clients[i], jsonText, false);
      }
    }
  }

  int clientCount() {
    int n = 0;
    for (int i = 0; i < MAX_CLIENTS; ++i) {
      if (_clients[i] && _clients[i].connected()) n++;
    }
    return n;
  }

private:
  static const int MAX_CLIENTS = 3;
  WiFiServer _server;
  WiFiClient _clients[MAX_CLIENTS];

  void assignSlot(WiFiClient &c) {
    for (int i = 0; i < MAX_CLIENTS; ++i) {
      if (!_clients[i] || !_clients[i].connected()) {
        _clients[i] = c;
        return;
      }
    }
    _clients[0].stop();
    _clients[0] = c;
  }

  bool performHandshake(WiFiClient &client) {
    unsigned long start = millis();
    String wsKey = "";
    String requestLine = "";
    while (millis() - start < 500) {
      if (client.available()) {
        String line = client.readStringUntil('\n');
        line.trim();
        if (requestLine.length() == 0) requestLine = line;
        if (line.length() == 0) break;
        if (line.startsWith("Sec-WebSocket-Key:") || line.startsWith("sec-websocket-key:")) {
          wsKey = line.substring(line.indexOf(':') + 1);
          wsKey.trim();
        }
      } else {
        delay(2);
      }
    }
    if (wsKey.length() == 0) return false;
    String acceptKey = computeWebSocketAcceptKey(wsKey);
    String resp =
      "HTTP/1.1 101 Switching Protocols\r\n"
      "Upgrade: websocket\r\n"
      "Connection: Upgrade\r\n"
      "Sec-WebSocket-Accept: " + acceptKey + "\r\n\r\n";
    client.print(resp);
    return true;
  }
};

// Upstream RFC 6455 WebSocket Client to FastAPI backend (/ws/device/<id>?token=<token>)
class AquaBackendWsClient {
public:
  bool isConnected() {
    return _connected && _client.connected();
  }

  bool connect(const AquaConfig &cfg) {
    if (strlen(cfg.backendHost) == 0 || strlen(cfg.deviceToken) == 0) return false;
    _client.stop();
    _connected = false;

    if (!_client.connect(cfg.backendHost, cfg.backendPort, 2500)) {
      return false;
    }

    uint8_t nonce[16];
    for (int i = 0; i < 16; ++i) nonce[i] = static_cast<uint8_t>(esp_random() & 0xFF);
    String wsKey = aquaBase64Encode(nonce, 16);

    String path = "/ws/device/";
    path += cfg.deviceId;
    path += "?token=";
    path += cfg.deviceToken;

    String req =
      "GET " + path + " HTTP/1.1\r\n"
      "Host: " + String(cfg.backendHost) + ":" + String(cfg.backendPort) + "\r\n"
      "Upgrade: websocket\r\n"
      "Connection: Upgrade\r\n"
      "Sec-WebSocket-Key: " + wsKey + "\r\n"
      "Sec-WebSocket-Version: 13\r\n\r\n";
    _client.print(req);

    unsigned long start = millis();
    bool switched = false;
    while (millis() - start < 2000) {
      if (_client.available()) {
        String line = _client.readStringUntil('\n');
        line.trim();
        if (line.indexOf("101") >= 0) switched = true;
        if (line.length() == 0) break;
      } else {
        delay(5);
      }
    }

    if (!switched) {
      _client.stop();
      return false;
    }
    _connected = true;
    return true;
  }

  void disconnect() {
    _client.stop();
    _connected = false;
  }

  bool sendJson(const String &json) {
    if (!isConnected()) return false;
    if (!writeWsTextFrame(_client, json, true)) {
      disconnect();
      return false;
    }
    return true;
  }

  void poll(WsTextHandler onMessage) {
    if (!isConnected()) return;
    String msg;
    if (readWsTextFrame(_client, msg, false)) {
      if (onMessage) onMessage(msg);
    } else if (!_client.connected()) {
      _connected = false;
    }
  }

private:
  WiFiClient _client;
  bool _connected = false;
};
