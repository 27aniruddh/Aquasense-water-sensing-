# Troubleshooting Guide

## 1. Sensor Readings & Echo Issues

### Readings stuck at `null` (`timeout_no_echo`)
- Confirm the AJ-SR04M board is powered from a **true 5 V rail** (`VIN` on USB-powered DevKit V1, or external 5 V supply with shared `GND`). Many AJ-SR04M boards fail to fire properly at 3.3 V.
- Verify the **10 kOhm / 15 kOhm resistor divider** on `GPIO 19` (`ECHO`): swapping the resistors drops signal voltage too low or risks damaging the pin.
- Confirm the waterproof cable connector on the AJ-SR04M is seated firmly.

### `Blind Zone Warning` (< 20 cm)
- The AJ-SR04M cannot measure objects closer than **20 cm**.
- Mount the sensor **25–30 cm above maximum full water level**, or increase `Sensor Mounting Offset` and verify `Full Tank Distance >= 20 cm`.

### Spurious readings like `604 cm` or sudden spikes
- AquaSense automatically filters spikes using a **median filter** (default window = 5) and rejects measurements beyond your configured `Max Measurable Distance`.
- Lower `Max Measurable Distance` in **Tank Configuration** (e.g., `150 cm` for a 100 cm tank + 25 cm offset) so stray acoustic reflections are immediately rejected.

---

## 2. Wi-Fi & Backend Connectivity

### Dashboard says "Disconnected / Stale Data"
- Confirm your ESP32 and backend PC are on the **same 2.4 GHz Wi-Fi network** (ESP32 does not support 5 GHz Wi-Fi).
- Check Windows Firewall: allow inbound TCP port `8000` on private networks so the ESP32 can reach FastAPI.
- Verify the ESP32 has the current **Device Auth Token** (`aq_...`). Open Serial Monitor (`115200` baud) — HTTP `401` indicates an invalid or rotated token.

### `Mixed Content` error when using Direct ESP32 WebSocket
- Browsers block insecure `ws://192.168.x.x:81/ws` connections if the dashboard is opened over `https://`.
- Use **Backend Relay Mode** (`ESP32 → FastAPI → WSS → Dashboard`), open the local dashboard via `http://localhost:5173`, or use **Bluetooth Low Energy (BLE)**.

### `aquasense.local` (mDNS) does not resolve on Android/Windows
- Enter the ESP32's numeric IPv4 address (printed in Serial Monitor on boot) in **Device Connection → ESP32 IP Address**.

---

## 3. Bluetooth Low Energy (Web Bluetooth)

### "Web Bluetooth Unavailable" message
- Web Bluetooth requires **Chrome, Edge, or Opera** on Windows/macOS/Android and a **secure context** (`https://` or `http://localhost`).
- Firefox and iOS Safari do not implement Web Bluetooth — use **Option A (Wi-Fi)** on those browsers.

### `AquaSense-ESP32` does not appear in browser chooser
- Ensure your Windows/laptop Bluetooth adapter is turned ON.
- Verify in Serial Monitor that `[BLE] Advertising as "AquaSense-ESP32"` printed on boot.
- Power-cycle the ESP32 if it remained paired to another device.
