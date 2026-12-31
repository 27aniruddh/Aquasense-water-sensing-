# Hardware Connection & Wiring Diagram

## Safety Warning
ESP32 GPIO pins operate at **3.3 V logic** and are **NOT 5 V tolerant**. Both the **AJ-SR04M** and standard **HC-SR04** output a **5 V** pulse on their `ECHO` pin when powered from 5 V. You **must** step down `ECHO` using a resistor voltage divider before connecting to `GPIO 19`.

```text
  +----------------------+                     +-----------------------------+
  |   AJ-SR04M / HC-SR04 |                     |     ESP32 DevKit V1         |
  |                      |                     |     (ESP32-WROOM-32)        |
  |  VCC  ---------------+-------------------->|  5V / VIN (Verified 5V)     |
  |                      |                     |                             |
  |  GND  ---------------+-------------------->|  GND                        |
  |                      |                     |                             |
  |  TRIG <--------------+---------------------|  GPIO 18                    |
  |                      |                     |                             |
  |  ECHO ---------------+---[ 10 kOhm ]---+-->|  GPIO 19 (3.0 V safe high)  |
  |                                        |   |                             |
  |                                    [ 15 kOhm ]                           |
  |                                        |   |                             |
  |                                       GND  +-----> Common GND            |
  +----------------------+                     +-----------------------------+
```

### Voltage Divider Calculation
$$V_{\text{GPIO 19}} = 5.0\text{ V} \times \frac{15\text{ k}\Omega}{10\text{ k}\Omega + 15\text{ k}\Omega} = 5.0\text{ V} \times 0.60 = 3.0\text{ V}$$

This safely satisfies ESP32 `V_IH` (>= 2.475 V) while staying well under the 3.3 V / 3.6 V absolute maximum rating.

---

## Signal Flow & Tank Mounting Geometry

```mermaid
flowchart LR
  S["AJ-SR04M Probe (Top Mount)"] -->|"TRIG 16us pulse (GPIO 18)"| E["ESP32 DevKit V1"]
  S -->|"ECHO 5V -> 10k/15k divider -> 3.0V (GPIO 19)"| E
  E -->|"Wi-Fi WebSocket / HTTP POST (X-Device-Token)"| B["FastAPI + SQLite Backend"]
  E -->|"BLE GATT Notify (7a100002-...)"| F["React PWA Dashboard"]
  B -->|"WebSocket /ws/live"| F
```

## Sensor Mounting & Blind Zone Best Practices
- **AJ-SR04M:** Physical blind zone is **~20 cm** (rated 20–800 cm). Mount the transducer **25–30 cm above your maximum (100% full) water level** so water never enters the 20 cm deadband.
- **HC-SR04:** Physical blind zone is **~2 cm** (rated 2–400 cm). Not waterproof — keep away from condensation inside closed tanks.
- Use a **verified 5 V power supply** capable of at least **500 mA – 1 A**; weak USB ports can cause Wi-Fi brownouts or erratic echoes.
