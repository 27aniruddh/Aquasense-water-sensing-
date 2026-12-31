# AquaSense dual AJ-SR04M and pH

The main firmware in `firmware/aquasense_esp32` samples two ultrasonic probes and includes both channels in Wi-Fi, Bluetooth, and USB telemetry. Sensor 1 uses GPIO 18/19; sensor 2 uses GPIO 25/26. The second probe is optional, so an unconnected sensor reports `null` while the first continues to work. In Arduino IDE select **Tools → Partition Scheme → Huge APP (3MB No OTA/1MB SPIFFS)** before compiling for a 4 MB ESP32; the default application partition is too small for this firmware.

For analog pH plus two probes, use the separate sketch in `firmware/AquaSenseDualPH` on an ESP32 Dev Module with NimBLE-Arduino 2.x. It sends readings over USB at 115200 baud and Bluetooth as AquaSense-DualPH, but does not provide the main firmware's Wi-Fi features. Choose one connection in the dashboard to avoid duplicate records.

| Channel | ESP32 pins |
| --- | --- |
| AJ-SR04M 1 | TRIG 18, ECHO 19 |
| AJ-SR04M 2 | TRIG 25, ECHO 26 |
| Conditioned analog pH output | GPIO 34 |

These are proposed pin assignments. Confirm them against your actual wiring before uploading. Use a common ground and level shift each 5 V echo for the 3.3 V ESP32. Use a pH interface board with a compatible analog output, never a bare probe directly on the ADC. Check the output range and conditioning with the module documentation.

Mount both probes at equal height above the same tank. The app averages the distances that pass the tank range and blind zone checks. One usable echo is sufficient. Without a valid echo the tank retains the last valid reading with its stale or fault indicator. The pH channel remains independent.

The dashboard and Live Monitoring show each probe's distance and calculated water level separately, with two animated sonar traces. The current pH value is shown beside both ultrasonic readings on a color-coded 0–14 scale; its marker transitions to each new calibrated reading and respects reduced-motion settings. The compact Live Monitoring view also includes Sensor 1, Sensor 2, and pH. The Web Bluetooth client prefers the paired-notification characteristic when available and decodes its binary sensor frame; it falls back to the legacy single-distance characteristic only when no paired stream exists. A warning is raised when valid probe distances differ by more than 15 cm; the saved alert is created after three consecutive samples and clears once the difference falls below 12 cm. If one probe stops reporting for three samples, the app raises a separate sensor warning. Large differences can come from surface turbulence or a probe obstruction/misalignment, so check that the water has settled before adjusting the mounts.

## Calibrate the analog pH board

1. Upload the sketch with both voltage constants at zero. Open Serial Monitor at 115200 baud and check the ph_mv field.
2. Follow the electrode instructions and record stable millivolts in separate pH 7 and pH 4 reference buffers. Rinse between buffers.
3. Set MV_AT_PH7 and MV_AT_PH4 to the two measured values in the sketch and upload again. Check both buffers again. No pH is calculated with zero or indistinguishable calibration values.
4. Close Serial Monitor before using Connect ESP32 via USB at http://127.0.0.1:5173/. Alternatively use Connect nearby ESP32 and select AquaSense-DualPH.

The dashboard labels values below 7 acidic, 7 neutral and above 7 alkaline. For a module that reports calibrated pH digitally, adapt the sketch to its protocol instead of using the analog formula.
