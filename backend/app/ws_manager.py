"""WebSocket connection manager for live dashboard clients and ESP32 devices."""

from __future__ import annotations

import asyncio
import json
from typing import Any

from fastapi import WebSocket


class ConnectionManager:
    """Broadcasts telemetry, alerts, and device status updates over WebSockets."""

    def __init__(self) -> None:
        self.dashboard_clients: set[WebSocket] = set()
        self.device_sockets: dict[str, WebSocket] = {}
        self._lock = asyncio.Lock()

    async def connect_dashboard(self, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self.dashboard_clients.add(websocket)

    async def disconnect_dashboard(self, websocket: WebSocket) -> None:
        async with self._lock:
            self.dashboard_clients.discard(websocket)

    async def register_device_socket(self, device_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            self.device_sockets[device_id] = websocket

    async def unregister_device_socket(self, device_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            if self.device_sockets.get(device_id) is websocket:
                self.device_sockets.pop(device_id, None)

    async def broadcast(self, event_type: str, payload: Any) -> None:
        message = json.dumps({"type": event_type, "payload": payload})
        async with self._lock:
            targets = list(self.dashboard_clients)
        stale: list[WebSocket] = []
        for client in targets:
            try:
                await client.send_text(message)
            except Exception:
                stale.append(client)
        if stale:
            async with self._lock:
                for client in stale:
                    self.dashboard_clients.discard(client)

    async def send_to_device(self, device_id: str, message: dict[str, Any]) -> bool:
        async with self._lock:
            ws = self.device_sockets.get(device_id)
        if ws is None:
            return False
        try:
            await ws.send_text(json.dumps(message))
            return True
        except Exception:
            await self.unregister_device_socket(device_id, ws)
            return False


ws_manager = ConnectionManager()
