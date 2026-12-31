import { useEffect, useRef, useState } from "react";
import type { SensorReading } from "../types/aquasense";
import { decodeTelemetry } from "./distance";

interface Port {
  open(options: { baudRate: number }): Promise<void>;
  readable: ReadableStream<Uint8Array>;
  close(): Promise<void>;
}

export function useSerial(onReading: (packet: Partial<SensorReading>) => void, deviceId: string) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [baud, setBaud] = useState(115200);
  const session = useRef<AbortController | null>(null);
  useEffect(() => () => session.current?.abort(), [deviceId]);

  async function toggle() {
    if (session.current) return session.current.abort();
    const serial = (navigator as Navigator & { serial?: { requestPort(): Promise<Port> } }).serial;
    if (!serial) return setStatus("Use Chrome or Edge on localhost or HTTPS.");
    const controller = new AbortController();
    session.current = controller;
    setBusy(true);
    let port: Port | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let timer = 0;
    const waiting = () => setStatus("No new distance. Check the baud rate and sensor output.");
    try {
      const selected = await serial.requestPort();
      if (controller.signal.aborted) return;
      await selected.open({ baudRate: baud });
      port = selected;
      reader = port.readable.getReader();
      controller.signal.addEventListener("abort", () => void reader?.cancel().catch(() => {}));
      setStatus("Waiting for distance…");
      timer = window.setTimeout(waiting, 10000);
      const decoder = new TextDecoder();
      let pending = "";

      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done || controller.signal.aborted) break;
        const lines = (pending + decoder.decode(value, { stream: true })).split(/[\r\n]+/);
        pending = lines.pop() || "";
        if (pending.length > 2048) pending = "";
        for (const line of lines) {
          const packet = decodeTelemetry(line.slice(Math.max(0, line.lastIndexOf("{"))));
          if (!packet) continue;
          const cm = packet.distance_cm;

          window.clearTimeout(timer);
          timer = window.setTimeout(waiting, 10000);
          setStatus("distance_1_cm" in packet ? "USB connected" : cm ? cm + " cm" : "No echo");
          onReading(packet);
        }
      }
      setStatus("USB disconnected");
    } catch (error) {
      setStatus(error instanceof DOMException && error.name === "NotFoundError" ? "" :
        "USB unavailable. Close Arduino Serial Monitor and check the cable.");
    } finally {
      window.clearTimeout(timer);
      reader?.releaseLock();
      await port?.close().catch(() => {});
      session.current = null;
      setBusy(false);
    }
  }
  return { status, busy, baud, setBaud, toggle };
}

