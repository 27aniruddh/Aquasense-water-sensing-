import type { Channels } from "./channels";
import { decodeTelemetry } from "./distance";
/**
 * Web Bluetooth Low Energy client for AquaSense ESP32.
 * UUIDs and 20-byte framing protocol match firmware/aquasense_esp32/ble_transport.h.
 */

export const AQUASENSE_BLE_SERVICE_UUID = "7a100001-9f4c-4c8a-b1a0-5b8e3e91a001";
export const AQUASENSE_BLE_TELEMETRY_UUID = "7a100002-9f4c-4c8a-b1a0-5b8e3e91a001";
export const AQUASENSE_BLE_COMMAND_UUID = "7a100003-9f4c-4c8a-b1a0-5b8e3e91a001";
export const AQUASENSE_BLE_DEVICE_INFO_UUID = "7a100004-9f4c-4c8a-b1a0-5b8e3e91a001";

const BLE_FRAME_MAGIC = 0xaa;
const BLE_HEADER_SIZE = 4;
const BLE_CHUNK_DATA = 16; // 4 + 16 = 20 bytes per GATT write/notify

export interface BleCompatibilityInfo {
  supported: boolean;
  secureContext: boolean;
  reason?: string;
}

export function checkWebBluetoothSupport(): BleCompatibilityInfo {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return { supported: false, secureContext: false, reason: "Browser environment unavailable." };
  }
  if (!window.isSecureContext) {
    return {
      supported: false,
      secureContext: false,
      reason: "Web Bluetooth requires a secure context (HTTPS or localhost). Use Wi-Fi or open via localhost/HTTPS.",
    };
  }
  if (!navigator.bluetooth) {
    return {
      supported: false,
      secureContext: true,
      reason: "This browser does not implement Web Bluetooth (use Chrome, Edge, or Opera on Desktop/Android, or switch to Wi-Fi).",
    };
  }
  return { supported: true, secureContext: true };
}

export interface BleRawTelemetryPacket extends Channels {
  device_id: string;
  sensor_type: string;
  distance_cm: number | null;
  raw_distance_cm?: number | null;
  water_height_cm: number | null;
  water_percentage: number | null;
  water_volume_liters: number | null;
  remaining_capacity_liters: number | null;
  sensor_valid: boolean;
  sensor_status: string;
  connection_type: string;
  wifi_rssi: number | null;
  uptime_seconds: number;
}

function getGattProperties(characteristic: BluetoothRemoteGATTCharacteristic) {
  const value: unknown = "properties" in characteristic ? characteristic.properties : null;
  if (typeof value !== "object" || value === null) return null;
  return {
    notify: Reflect.get(value, "notify") === true,
    indicate: Reflect.get(value, "indicate") === true,
    write: Reflect.get(value, "write") === true,
    writeWithoutResponse: Reflect.get(value, "writeWithoutResponse") === true,
  };
}

function decodeTrioTelemetry(bytes: Uint8Array): BleRawTelemetryPacket | null {
  if (bytes.length !== 20) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(14, true) !== 0xa304) return null;

  const distance1Mm = view.getInt16(2, true);
  const distance2Mm = view.getInt16(4, true);
  const distance1 = distance1Mm >= 0 ? distance1Mm / 10 : null;
  const distance2 = distance2Mm >= 0 ? distance2Mm / 10 : null;
  const distances = [distance1, distance2].filter((value): value is number => value !== null);
  const distance = distances.length > 0
    ? distances.reduce((sum, value) => sum + value, 0) / distances.length
    : null;
  const levelMm = view.getInt16(16, true);
  const depthMm = view.getUint16(18, true);
  const ph100 = view.getInt16(6, true);

  return {
    device_id: "AQUASENSE_001",
    sensor_type: "AJ-SR04M",
    distance_1_cm: distance1,
    distance_2_cm: distance2,
    distance_cm: distance,
    raw_distance_cm: distance,
    water_height_cm: levelMm >= 0 ? levelMm / 10 : null,
    water_percentage: levelMm >= 0 && depthMm > 0
      ? Math.min(100, (levelMm / depthMm) * 100)
      : null,
    water_volume_liters: null,
    remaining_capacity_liters: null,
    ph: ph100 >= 0 ? ph100 / 100 : null,
    ph_mv: view.getUint16(8, true),
    sensor_valid: distances.length > 0,
    sensor_status: distances.length === 2
      ? "healthy"
      : distances.length === 1 ? "partial_sensor_failure" : "timeout_no_echo",
    connection_type: "ble",
    wifi_rssi: null,
    uptime_seconds: 0,
  };
}

export class AquaBleClient {
  private device: BluetoothDevice | null = null;
  private telemetryChar: BluetoothRemoteGATTCharacteristic | null = null;
  private commandChar: BluetoothRemoteGATTCharacteristic | null = null;
  private txMsgId = 0;

  // Frame reassembly state
  private rxMsgId = -1;
  private rxTotalChunks = 0;
  private rxChunks: Map<number, Uint8Array> = new Map();
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();

  public packetsReceived = 0;
  public messagesReassembled = 0;

  private onPacketCb?: (pkt: BleRawTelemetryPacket) => void;
  private onDisconnectCb?: () => void;

  constructor(callbacks: {
    onTelemetry: (pkt: BleRawTelemetryPacket) => void;
    onDisconnect: () => void;
  }) {
    this.onPacketCb = callbacks.onTelemetry;
    this.onDisconnectCb = callbacks.onDisconnect;
  }

  public get connectedDeviceName(): string | null {
    return this.device?.name || null;
  }

  public get isConnected(): boolean {
    return Boolean(this.device?.gatt?.connected);
  }

  public get canSendCommands(): boolean {
    return this.isConnected && this.commandChar !== null;
  }

  public async scanAndConnect(): Promise<{ deviceName: string; deviceInfo?: Record<string, unknown> }> {
    const compat = checkWebBluetoothSupport();
    if (!compat.supported) {
      throw new Error(compat.reason || "Web Bluetooth unavailable.");
    }

    const device = await navigator.bluetooth!.requestDevice({
      filters: [
        { namePrefix: "AquaSense" },
        { services: [AQUASENSE_BLE_SERVICE_UUID] },
      ],
      optionalServices: [AQUASENSE_BLE_SERVICE_UUID],
    });

    this.device = device;
    device.addEventListener("gattserverdisconnected", this.handleGattDisconnect);
    return await this.connectToExistingDevice();
  }

  public async reconnect(): Promise<{ deviceName: string; deviceInfo?: Record<string, unknown> }> {
    if (!this.device) {
      throw new Error("No previously selected Bluetooth device to reconnect.");
    }
    return await this.connectToExistingDevice();
  }

  private async connectToExistingDevice(): Promise<{
    deviceName: string;
    deviceInfo?: Record<string, unknown>;
  }> {
    if (!this.device?.gatt) {
      throw new Error("Selected Bluetooth device does not expose a GATT server.");
    }
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(AQUASENSE_BLE_SERVICE_UUID);
    this.telemetryChar = await service.getCharacteristic(AQUASENSE_BLE_TELEMETRY_UUID);
    this.commandChar = null;
    try {
      const alternate = await service.getCharacteristic(AQUASENSE_BLE_COMMAND_UUID);
      const properties = getGattProperties(alternate);
      if (properties?.notify || properties?.indicate) {
        // Dual-probe AquaSense firmware uses this characteristic for its paired telemetry stream.
        this.telemetryChar = alternate;
      }
      if (properties?.write || properties?.writeWithoutResponse) {
        this.commandChar = alternate;
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
    }

    let deviceInfo: Record<string, unknown> | undefined;
    try {
      const infoChar = await service.getCharacteristic(AQUASENSE_BLE_DEVICE_INFO_UUID);
      const properties = getGattProperties(infoChar);
      const payload = JSON.parse(this.decoder.decode(await infoChar.readValue()));
      // AquaSenseFix reuses the info UUID for [A mm, B mm, estimated pH x 100].
      // At startup the characteristic contains [] until the first measurement.
      if ((properties?.notify || properties?.indicate) && Array.isArray(payload)
          && (payload.length === 0 || (payload.length === 3 && payload.every(Number.isInteger)))) {
        this.telemetryChar = infoChar;
      } else if (payload && !Array.isArray(payload) && typeof payload === "object") {
        deviceInfo = payload;
      }
    } catch {
      deviceInfo = undefined;
    }

    this.telemetryChar.addEventListener("characteristicvaluechanged", this.handleNotification);
    await this.telemetryChar.startNotifications();

    return {
      deviceName: this.device.name || "AquaSense-ESP32",
      deviceInfo,
    };
  }

  public async disconnect(): Promise<void> {
    if (this.telemetryChar) {
      try {
        this.telemetryChar.removeEventListener("characteristicvaluechanged", this.handleNotification);
        await this.telemetryChar.stopNotifications();
      } catch {
        // ignore if already disconnected
      }
    }
    if (this.device?.gatt?.connected) {
      this.device.gatt.disconnect();
    }
    this.telemetryChar = null;
    this.commandChar = null;
  }

  public async sendCommand(payload: Record<string, unknown>): Promise<void> {
    if (!this.isConnected) {
      throw new Error("Bluetooth device is not connected.");
    }
    if (!this.commandChar) {
      throw new Error("This Bluetooth connection supports monitoring only.");
    }
    const jsonBytes = this.encoder.encode(JSON.stringify(payload));
    const totalChunks = Math.max(1, Math.ceil(jsonBytes.length / BLE_CHUNK_DATA));
    const msgId = (this.txMsgId = (this.txMsgId + 1) & 0xff);

    for (let idx = 0; idx < totalChunks; idx++) {
      const offset = idx * BLE_CHUNK_DATA;
      const slice = jsonBytes.subarray(offset, offset + BLE_CHUNK_DATA);
      const frame = new Uint8Array(BLE_HEADER_SIZE + slice.length);
      frame[0] = BLE_FRAME_MAGIC;
      frame[1] = msgId;
      frame[2] = idx;
      frame[3] = totalChunks;
      frame.set(slice, BLE_HEADER_SIZE);

      if (this.commandChar.writeValueWithoutResponse) {
        await this.commandChar.writeValueWithoutResponse(frame);
      } else {
        await this.commandChar.writeValue(frame);
      }
    }
  }

  private handleGattDisconnect = (): void => {
    this.rxChunks.clear();
    this.rxMsgId = -1;
    this.onDisconnectCb?.();
  };

  private handleNotification = (event: Event): void => {
    const chr = event.target as BluetoothRemoteGATTCharacteristic | null;
    if (!chr?.value) return;

    const bytes = new Uint8Array(chr.value.buffer, chr.value.byteOffset, chr.value.byteLength);
    if (bytes.length === 0) return;
    this.packetsReceived += 1;

    const trioPacket = decodeTrioTelemetry(bytes);
    if (trioPacket) {
      this.messagesReassembled += 1;
      this.onPacketCb?.(trioPacket);
      return;
    }

    // Framed chunk [0xAA, msgId, chunkIdx, totalChunks, ...data]
    if (bytes[0] === BLE_FRAME_MAGIC && bytes.length >= BLE_HEADER_SIZE) {
      const msgId = bytes[1];
      const chunkIdx = bytes[2];
      const totalChunks = bytes[3];
      const payload = bytes.slice(BLE_HEADER_SIZE);

      if (totalChunks === 0 || chunkIdx >= totalChunks) return;
      if (msgId !== this.rxMsgId) {
        this.rxMsgId = msgId;
        this.rxTotalChunks = totalChunks;
        this.rxChunks.clear();
      }
      this.rxChunks.set(chunkIdx, payload);

      if (this.rxChunks.size === this.rxTotalChunks) {
        let totalLen = 0;
        const ordered: Uint8Array[] = [];
        for (let i = 0; i < this.rxTotalChunks; i++) {
          const part = this.rxChunks.get(i);
          if (!part) return;
          ordered.push(part);
          totalLen += part.length;
        }
        const merged = new Uint8Array(totalLen);
        let cursor = 0;
        for (const part of ordered) {
          merged.set(part, cursor);
          cursor += part.length;
        }
        this.rxChunks.clear();
        this.rxMsgId = -1;
        this.decodeAndEmit(this.decoder.decode(merged));
      }
      return;
    }

    // Fallback: single unframed JSON notification
    this.decodeAndEmit(this.decoder.decode(bytes));
  };

  private decodeAndEmit(jsonStr: string): void {
    try {
      const parsed = decodeTelemetry(jsonStr);
      if (!parsed) return;
      this.messagesReassembled += 1;
      this.onPacketCb?.(parsed);
    } catch {
      // Ignore malformed/partial frames safely
    }
  }

}
