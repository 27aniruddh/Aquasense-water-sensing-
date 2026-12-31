# Arduino IDE Setup & ESP32 Firmware Upload Guide

## 1. Install ESP32 Board Package in Arduino IDE
1. Open **Arduino IDE 2.x**.
2. Go to **File → Preferences**.
3. In **Additional Boards Manager URLs**, add:
   ```text
   https://espressif.github.io/arduino-esp32/package_esp32_index.json
   ```
4. Open **Tools → Board → Boards Manager**, search for **esp32** by **Espressif Systems**, and install (compatible with ESP32 Arduino Core 2.x, 3.x, and 4.0.0+).

## 2. Libraries Used
All required libraries are **built directly into the ESP32 Arduino Core** — no fragile third-party WebSocket or JSON package conflicts:
- `WiFi.h`
- `WebServer.h`
- `ESPmDNS.h`
- `DNSServer.h`
- `Preferences.h`
- `BLE.h` (Core 4.0+) / `BLEDevice.h` (Core 2.x/3.x, auto-selected by `ble_transport.h`)
- `SHA1Builder.h` (`Hash`)

## 3. Select Board & Upload Firmware
1. Open `aquasense/firmware/aquasense_esp32/aquasense_esp32.ino` in Arduino IDE.
2. Select **Tools → Board → esp32 → ESP32 Dev Module** (or **DOIT ESP32 DEVKIT V1**).
3. **IMPORTANT — Set Partition Scheme for Dual Wi-Fi + BLE:**
   Go to **Tools → Partition Scheme → Huge APP (3MB No OTA/1MB SPIFFS)** (or **Minimal SPIFFS (1.9MB APP with OTA)**). Dual Wi-Fi + Bluetooth stacks exceed the default 1.25 MB partition.
4. Select your **Port** (e.g., `COM3` or `COM4` on Windows; install CP210x or CH340 USB-UART driver if no port appears).
5. Set Upload Speed to `921600` (or `115200` if upload fails).
6. Click **Upload**. (Hold the `BOOT` button on older DevKit V1 boards if "Connecting..." stalls.)

## 4. Provision Wi-Fi & Device Auth Token (No Hardcoded Credentials)
Never hardcode personal Wi-Fi passwords in source files. Choose any of these 3 built-in provisioning methods:

### Method A — Captive Portal Hotspot (Recommended for Beginners)
1. On first boot (or hold the ESP32 `BOOT` button for **3 seconds**), the ESP32 broadcasts Wi-Fi network **`AquaSense-Setup-XXXX`**.
2. Connect with your phone or laptop and open **`http://192.168.4.1`**.
3. Enter your **Wi-Fi SSID**, **Wi-Fi Password**, **FastAPI Backend IP** (e.g., `192.168.1.100`), **Port** (`8000`), and the **Device Auth Token** (`aq_...`) generated in the AquaSense dashboard (**Device Connection → Generate Token**).
4. Click **Save & Connect**.

### Method B — Provision Over Bluetooth (Web Bluetooth)
1. Open AquaSense in Chrome/Edge → **Device Connection → Option B (BLE)**.
2. Click **Scan for Devices** and pick **`AquaSense-ESP32`**.
3. Fill in **Configure ESP32 Wi-Fi Over Bluetooth** and click **Push Wi-Fi & Token to ESP32 via BLE**.

### Method C — USB Serial Monitor (115200 Baud)
Open Arduino **Serial Monitor** at **115200 baud** (`Newline` line ending) and send:
```text
SET_WIFI YourNetworkSSID|YourPassword
SET_BACKEND 192.168.1.100|8000
SET_TOKEN aq_paste_token_here
STATUS
```
