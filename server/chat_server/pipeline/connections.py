"""WebSocket clients of the chat server."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import WebSocket

from . import LOGGER_NAME

logger = logging.getLogger(LOGGER_NAME)


# ── WebSocket manager ──────────────────────────────────────────────────────
class ConnectionManager:
    """Manages active WebSocket connections and sends broadcasts.

    Thread safety: Not thread-safe. All methods must be called from the
    asyncio event loop.
    """

    def __init__(self) -> None:
        self.active: list[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        """Accept a new WebSocket connection and register it.

        Args:
            ws: The incoming WebSocket connection.
        """
        await ws.accept()
        self.active.append(ws)
        logger.info(f"[ws] Client connected: {ws.client} (total {len(self.active)})")

    def disconnect(self, ws: WebSocket) -> None:
        """Remove a WebSocket connection from the active list.

        Args:
            ws: The WebSocket connection to remove.
        """
        if ws in self.active:
            self.active.remove(ws)
        logger.info(f"[ws] Client disconnected ({len(self.active)} remaining)")

    async def broadcast(self, data: dict[str, Any]) -> None:
        """Send a JSON object to all active clients.

        Failed connections are removed automatically.

        Args:
            data: The JSON-serializable dict to send.
        """
        dead: list[WebSocket] = []
        for ws in self.active:
            try:
                await ws.send_json(data)
            except Exception as exc:
                logger.warning(f"[ws] Broadcast failed, removing client: {exc}", exc_info=True)
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)
