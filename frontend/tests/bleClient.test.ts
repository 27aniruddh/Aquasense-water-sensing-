import { afterEach, expect, it, vi } from "vitest";
import { AquaBleClient, AQUASENSE_BLE_TELEMETRY_UUID, AQUASENSE_BLE_COMMAND_UUID } from "../src/utils/bleClient";

afterEach(() => { vi.unstubAllGlobals(); });

it("receives telemetry without commands and rediscovers command support on reconnect", async () => {
  const stream = Object.assign(new EventTarget(), {
    startNotifications: vi.fn(), stopNotifications: vi.fn(),
    properties: { notify: true },
    value: new DataView(new TextEncoder().encode('{"distance_cm":42}').buffer),
  });
  const command = { properties: { write: true }, writeValue: vi.fn() };
  let writable = false;
  const service = {
    async getCharacteristic(uuid: string) {
      if (uuid === AQUASENSE_BLE_TELEMETRY_UUID) return stream;
      if (writable && uuid === AQUASENSE_BLE_COMMAND_UUID) return command;
      throw new DOMException("Missing", "NotFoundError");
    },
  };
  const gatt = {
    connected: false,
    async connect() { this.connected = true; return this; },
    disconnect() { this.connected = false; },
    getPrimaryService: async () => service,
  };
  const device = Object.assign(new EventTarget(), { gatt });
  vi.stubGlobal("window", { isSecureContext: true });
  vi.stubGlobal("navigator", { bluetooth: { requestDevice: async () => device } });
  const onTelemetry = vi.fn();
  const client = new AquaBleClient({ onTelemetry, onDisconnect: vi.fn() });
  await client.scanAndConnect();
  expect(stream.startNotifications).toHaveBeenCalledOnce();
  stream.dispatchEvent(new Event("characteristicvaluechanged"));
  expect(onTelemetry).toHaveBeenCalledWith({ distance_cm: 42 });
  expect(client.canSendCommands).toBe(false);
  await expect(client.sendCommand({})).rejects.toThrow("monitoring only");
  await client.disconnect();
  writable = true;
  await client.reconnect();
  expect(client.canSendCommands).toBe(true);
  await client.sendCommand({});
  expect(command.writeValue).toHaveBeenCalledOnce();
});

it("reassembles and emits both sensor channels from framed BLE notifications", async () => {
  const stream = Object.assign(new EventTarget(), {
    startNotifications: vi.fn(),
    stopNotifications: vi.fn(),
    value: new DataView(new ArrayBuffer(0)),
  });
  const service = {
    async getCharacteristic(uuid: string) {
      if (uuid === AQUASENSE_BLE_TELEMETRY_UUID) return stream;
      throw new DOMException("Missing", "NotFoundError");
    },
  };
  const gatt = {
    connected: false,
    async connect() { this.connected = true; return this; },
    disconnect() { this.connected = false; },
    getPrimaryService: async () => service,
  };
  const device = Object.assign(new EventTarget(), { gatt });
  vi.stubGlobal("window", { isSecureContext: true });
  vi.stubGlobal("navigator", { bluetooth: { requestDevice: async () => device } });
  const onTelemetry = vi.fn();
  const client = new AquaBleClient({ onTelemetry, onDisconnect: vi.fn() });
  await client.scanAndConnect();

  const payload = new TextEncoder().encode('{"distance_1_cm":42,"distance_2_cm":59}');
  const totalChunks = Math.ceil(payload.length / 16);
  for (let index = 0; index < totalChunks; index += 1) {
    const chunk = payload.subarray(index * 16, (index + 1) * 16);
    const frame = new Uint8Array(4 + chunk.length);
    frame.set([0xaa, 7, index, totalChunks]);
    frame.set(chunk, 4);
    stream.value = new DataView(frame.buffer);
    stream.dispatchEvent(new Event("characteristicvaluechanged"));
  }

  expect(onTelemetry).toHaveBeenCalledOnce();
  expect(onTelemetry.mock.calls[0][0]).toMatchObject({
    distance_1_cm: 42,
    distance_2_cm: 59,
  });
});

it("subscribes to the alternate paired-telemetry characteristic and decodes the ESP32 packet", async () => {
  const legacyStream = Object.assign(new EventTarget(), {
    startNotifications: vi.fn(),
    stopNotifications: vi.fn(),
    properties: { notify: true },
    value: new DataView(new ArrayBuffer(0)),
  });
  const pairedStream = Object.assign(new EventTarget(), {
    startNotifications: vi.fn(),
    stopNotifications: vi.fn(),
    properties: { notify: true, read: true },
    value: new DataView(new ArrayBuffer(0)),
  });
  const service = {
    async getCharacteristic(uuid: string) {
      if (uuid === AQUASENSE_BLE_TELEMETRY_UUID) return legacyStream;
      if (uuid === AQUASENSE_BLE_COMMAND_UUID) return pairedStream;
      throw new DOMException("Missing", "NotFoundError");
    },
  };
  const gatt = {
    connected: false,
    async connect() { this.connected = true; return this; },
    disconnect() { this.connected = false; },
    getPrimaryService: async () => service,
  };
  const device = Object.assign(new EventTarget(), { gatt });
  vi.stubGlobal("window", { isSecureContext: true });
  vi.stubGlobal("navigator", { bluetooth: { requestDevice: async () => device } });
  const onTelemetry = vi.fn();
  const client = new AquaBleClient({ onTelemetry, onDisconnect: vi.fn() });
  await client.scanAndConnect();

  const frame = new ArrayBuffer(20);
  const view = new DataView(frame);
  view.setUint16(0, 203, true);
  view.setInt16(2, 667, true);
  view.setInt16(4, 204, true);
  view.setInt16(6, 742, true);
  view.setUint16(8, 1660, true);
  view.setUint16(14, 0xa304, true);
  view.setInt16(16, 550, true);
  view.setUint16(18, 1000, true);
  pairedStream.value = view;
  pairedStream.dispatchEvent(new Event("characteristicvaluechanged"));

  expect(legacyStream.startNotifications).not.toHaveBeenCalled();
  expect(pairedStream.startNotifications).toHaveBeenCalledOnce();
  expect(onTelemetry).toHaveBeenCalledOnce();
  expect(onTelemetry.mock.calls[0][0]).toMatchObject({
    distance_1_cm: 66.7,
    distance_2_cm: 20.4,
    ph: 7.42,
    ph_mv: 1660,
    water_height_cm: 55,
  });
  expect(onTelemetry.mock.calls[0][0].water_percentage).toBeCloseTo(55);
});

it("uses AquaSenseFix 0004 instead of the legacy single distance", async () => {
  const stream = Object.assign(new EventTarget(), {
    properties: {notify:true, read:true}, startNotifications:vi.fn(),
    readValue:async () => new DataView(new TextEncoder().encode("[]").buffer),
    value:new DataView(new TextEncoder().encode("[1806,205,671]").buffer)
  });
  const legacy = { startNotifications:vi.fn(), addEventListener:vi.fn() };
  const service = {async getCharacteristic(id:string) {
    if (id.startsWith("7a100004")) return stream;
    if (id === AQUASENSE_BLE_TELEMETRY_UUID) return legacy;
    throw new DOMException("Missing","NotFoundError");
  }};
  const server = {getPrimaryService:async()=>service};
  const device = Object.assign(new EventTarget(), {gatt:{connect:async()=>server}});
  vi.stubGlobal("window", {isSecureContext:true});
  vi.stubGlobal("navigator",{bluetooth:{requestDevice:async()=>device}});
  const onTelemetry=vi.fn();
  await new AquaBleClient({onTelemetry,onDisconnect:vi.fn()}).scanAndConnect();
  expect(legacy.startNotifications).not.toHaveBeenCalled();
  expect(stream.startNotifications).toHaveBeenCalledOnce();
  stream.dispatchEvent(new Event("characteristicvaluechanged"));
  expect(onTelemetry).toHaveBeenCalledWith(expect.objectContaining({
    distance_1_cm:180.6,distance_2_cm:20.5,ph:6.71
  }));
  stream.value=new DataView(new TextEncoder().encode("[-1,210,680]").buffer);
  stream.dispatchEvent(new Event("characteristicvaluechanged"));
  expect(onTelemetry).toHaveBeenLastCalledWith(expect.objectContaining({
    distance_1_cm:null,distance_2_cm:21,distance_cm:21,ph:6.8
  }));
});
