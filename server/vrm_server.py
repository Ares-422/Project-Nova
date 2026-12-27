"""
server.py  –  VRM Trigger Server (Port 8000)

Uses ConfigHub for all path and server settings.
Defines explicit interfaces, thread safety, and prevents silent failures.
"""

import asyncio
import json
import logging
import sys
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path

import coloredlogs
import httpx
import uvicorn
from fastapi import Depends, FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator, model_validator

# ---------------------------------------------------------------------------
# Module Exports
# ---------------------------------------------------------------------------
__all__ = [
    "app",
    "ConnectionManager",
    "ServerConfig",
    "TalkRequest",
    "TalkResponse",
    "SetStateRequest",
    "SetStateResponse",
    "HealthResponse",
    "VRMServerError",
    "NoClientsError",
    "AnimationServerError",
]

# ---------------------------------------------------------------------------
# ConfigHub (Requires config_hub to be installed or in PYTHONPATH)
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    project_root = Path(__file__).resolve().parent.parent
    if str(project_root) not in sys.path:
        sys.path.insert(0, str(project_root))

from config_hub import HUB
from config_hub.main_chat import flatten_main_chat
from config_hub.security import get_bind_host, require_api_key, websocket_authorized

_vrm_cfg: dict = HUB.load_yaml_config("vrm_ping_config.yaml", env_var="VRM_CONFIG_PATH")
_main_cfg: dict = HUB.load_yaml_config("main_chat.yaml", env_var="MAIN_CHAT_CONFIG_PATH")
_main: dict = flatten_main_chat(_main_cfg)


# ---------------------------------------------------------------------------
# Module Exceptions (Rule 4)
# ---------------------------------------------------------------------------
class VRMServerError(Exception):
    """Base exception for VRM server module."""


class NoClientsError(VRMServerError):
    """Raised when no VRM clients are connected."""


class AnimationServerError(VRMServerError):
    """Raised when animation server is unreachable."""


# ---------------------------------------------------------------------------
# Configuration Schema (Rule 6)
# ---------------------------------------------------------------------------
@dataclass
class ServerConfig:
    """Schema for VRM server configuration. Single source of truth for settings."""

    anim_server_base: str = _vrm_cfg.get("animation_server_url") or HUB.get_service_url(
        "animation_server", default="http://localhost:8002"
    )
    anim_server_timeout_s: float = float(_vrm_cfg.get("animation_server_timeout", 3.0))
    anim_health_timeout_s: float = float(_vrm_cfg.get("animation_health_timeout", 1.0))
    vrm_server_port: int = int(_vrm_cfg.get("vrm_server_port", HUB.get_service_port("vrm_server", 8000)))
    audio_dir: Path = (
        Path(_vrm_cfg.get("audio_dir", "audio"))
        if Path(_vrm_cfg.get("audio_dir", "audio")).is_absolute()
        else HUB.project_root / _vrm_cfg.get("audio_dir", "audio")
    )
    cors_origins: list[str] = field(
        default_factory=lambda: _main.get(
            "cors_origins",
            [
                "http://localhost:5173",
                "http://127.0.0.1:5173",
                "http://localhost:8080",
                "http://127.0.0.1:8080",
                f"http://localhost:{int(_vrm_cfg.get('vrm_server_port', 8000))}",
            ],
        )
    )
    log_level: str = _main.get("log_level", "INFO")
    default_expression: str = _vrm_cfg.get("default_expression", "neutral")
    default_anim_delay: float = float(_vrm_cfg.get("default_animation_delay", 0.0))
    ws_heartbeat_timeout_s: float = float(_vrm_cfg.get("ws_heartbeat_timeout", 30.0))
    client_timeout_s: float = float(_vrm_cfg.get("client_timeout", 60.0))

    def __post_init__(self):
        """Validate configuration at startup. Fail fast and loud."""
        if self.vrm_server_port not in range(1, 65536):
            raise ValueError(f"Invalid port: {self.vrm_server_port}")
        if self.anim_server_timeout_s <= 0:
            raise ValueError(f"Timeout must be positive: {self.anim_server_timeout_s}")


CFG = ServerConfig()

# ---------------------------------------------------------------------------
# Logging (Rule 5)
# ---------------------------------------------------------------------------
coloredlogs.install(
    level=CFG.log_level,
    stream=__import__("sys").stdout,
    fmt="%(asctime)s,%(msecs)03d %(hostname)s %(name)s[%(process)d] %(levelname)s %(message)s",
)
logger = logging.getLogger(__name__)

logger.info("[server] Configuration loaded. AUDIO_DIR=%s", CFG.audio_dir)
logger.info("[server] ANIM_SERVER=%s", CFG.anim_server_base)
logger.info("[server] CORS_ORIGINS=%s", CFG.cors_origins)


# ---------------------------------------------------------------------------
# Animation-Server helper
# ---------------------------------------------------------------------------
async def _fetch_animation_manifest(name: str) -> dict | None:
    """Fetch an animation manifest from the animation server (manifest host).

    Replaces the earlier separate broadcast call to the animation server:
    instead of that server notifying the client on its own (over a second WS
    connection), the manifest is fetched here and becomes part of the ONE
    unified start_animation payload that /talk sends to the client.
    """
    try:
        async with httpx.AsyncClient(timeout=CFG.anim_server_timeout_s) as client:
            r = await client.get(f"{CFG.anim_server_base}/api/manifest/{name}")
            if r.status_code == 200:
                logger.info("[AnimSync] Manifest '%s' loaded.", name)
                return r.json()
            if r.status_code == 404:
                logger.warning("[AnimSync] Manifest '%s' not found (404).", name)
            else:
                logger.warning("[AnimSync] Animation server responded %d: %s", r.status_code, r.text[:80])
            return None
    except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:
        logger.warning("[AnimSync] Animation server unreachable: %s", exc)
        return None


# ---------------------------------------------------------------------------
# Connection manager (Rule 7 & 9)
# ---------------------------------------------------------------------------
class ConnectionManager:
    """Manages WebSocket connections to VRM clients and status monitors.

    Thread-safe: All mutations of _clients and _status are protected by asyncio.Lock.
    """

    def __init__(self, client_timeout_s: float = 60.0):
        self._clients: dict[WebSocket, float] = {}
        self._status: set[WebSocket] = set()
        self._clients_lock = asyncio.Lock()
        self._status_lock = asyncio.Lock()
        self._client_timeout_s = client_timeout_s
        self._cleanup_task: asyncio.Task | None = None

    async def start_cleanup(self):
        """Start the background task for cleaning up stale clients."""
        self._cleanup_task = asyncio.create_task(self._cleanup_stale_clients())

    async def stop_cleanup(self):
        """Cancel the background cleanup task on shutdown."""
        if self._cleanup_task:
            self._cleanup_task.cancel()
            try:
                await self._cleanup_task
            except asyncio.CancelledError:
                pass

    async def connect(self, ws: WebSocket):
        """Accept and register a new VRM client."""
        await ws.accept()
        import time

        async with self._clients_lock:
            self._clients[ws] = time.monotonic()
        logger.info("[ws] Client connected: %s (total %d)", ws.client, self.client_count)
        await self._broadcast_status()

    async def disconnect(self, ws: WebSocket):
        """Remove a VRM client."""
        async with self._clients_lock:
            self._clients.pop(ws, None)
        logger.info("[ws] Client disconnected: %s (total %d)", ws.client, self.client_count)
        await self._broadcast_status()

    async def broadcast(self, message: dict) -> int:
        """Broadcast a message to all connected VRM clients."""
        if not self._clients:
            logger.info("[broadcast] No VRM clients – message dropped.")
            return 0

        data = json.dumps(message)
        dead: list[WebSocket] = []
        sent = 0

        async with self._clients_lock:
            targets = list(self._clients.keys())

        for ws in targets:
            try:
                await ws.send_text(data)
                import time

                async with self._clients_lock:
                    self._clients[ws] = time.monotonic()
                sent += 1
            except Exception as exc:
                logger.warning("[broadcast] Send failed for %s: %s", ws.client, exc, exc_info=True)
                dead.append(ws)

        for ws in dead:
            await self.disconnect(ws)

        logger.info("[broadcast] Sent to %d/%d client(s).", sent, len(targets))
        return sent

    async def touch(self, ws: WebSocket):
        """Update the last active timestamp for a client.

        Thread-safe: Protected by asyncio.Lock.
        A successful send or receive means the connection is alive.
        """
        import time

        async with self._clients_lock:
            if ws in self._clients:
                self._clients[ws] = time.monotonic()

    @property
    def client_count(self) -> int:
        """Return the current number of connected VRM clients."""
        return len(self._clients)

    async def connect_status(self, ws: WebSocket):
        """Accept and register a status monitor client."""
        await ws.accept()
        async with self._status_lock:
            self._status.add(ws)
        await ws.send_text(json.dumps({"type": "count_update", "count": self.client_count}))

    async def disconnect_status(self, ws: WebSocket):
        """Remove a status monitor client."""
        async with self._status_lock:
            self._status.discard(ws)

    async def _broadcast_status(self):
        """Internal: broadcast client count to all status monitors."""
        msg = json.dumps({"type": "count_update", "count": self.client_count})
        dead: list[WebSocket] = []

        async with self._status_lock:
            targets = list(self._status)

        for ws in targets:
            try:
                await ws.send_text(msg)
            except Exception as exc:
                logger.warning("[status] Send failed: %s", exc, exc_info=True)
                dead.append(ws)

        async with self._status_lock:
            for ws in dead:
                self._status.discard(ws)

    async def _cleanup_stale_clients(self):
        """Periodically remove clients that have not been touched within the timeout.

        A client is considered 'alive' as long as the server can successfully
        send data to it (touch is called on successful send/receive).
        Truly dead connections will fail on send and be removed by broadcast().
        """
        import time

        while True:
            await asyncio.sleep(self._client_timeout_s)
            now = time.monotonic()
            stale: list[WebSocket] = []

            async with self._clients_lock:
                for ws, ts in self._clients.items():
                    if now - ts > self._client_timeout_s:
                        stale.append(ws)

            for ws in stale:
                logger.warning("[manager] Stale client removed: %s", ws.client)
                await self.disconnect(ws)


manager = ConnectionManager(client_timeout_s=CFG.client_timeout_s)


# ---------------------------------------------------------------------------
# Lifespan
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage server startup and shutdown events."""
    logger.info("[server] Starting up – port=%d, audio_dir=%s", CFG.vrm_server_port, CFG.audio_dir)
    CFG.audio_dir.mkdir(parents=True, exist_ok=True)
    await manager.start_cleanup()
    yield
    logger.info("[server] Shutting down...")
    await manager.stop_cleanup()


# ---------------------------------------------------------------------------
# App & Exception Handlers
# ---------------------------------------------------------------------------
app = FastAPI(
    title="VRM Trigger Server",
    description="WebSocket broadcast server for Nova VRM avatar + audio/animation sync.",
    version="4.0.0",
    lifespan=lifespan,
)


@app.exception_handler(NoClientsError)
async def no_clients_handler(request: Request, exc: NoClientsError):
    """Return 503 when no clients are connected."""
    return JSONResponse(status_code=503, content={"detail": str(exc)})


app.add_middleware(
    CORSMiddleware,
    allow_origins=CFG.cors_origins,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-API-Key"],
)
# StaticFiles validates the directory at mount time (import), so it must exist
# before the lifespan startup hook runs.
CFG.audio_dir.mkdir(parents=True, exist_ok=True)
app.mount("/audio", StaticFiles(directory=str(CFG.audio_dir)), name="audio")


# ---------------------------------------------------------------------------
# Pydantic models (Rule 10)
# ---------------------------------------------------------------------------
VALID_EXPRESSIONS = {
    "neutral",
    "happy",
    "sad",
    "angry",
    "surprised",
    "relaxed",
}

VALID_STATES = {"idle", "listening", "thinking", "talking"}


class TalkRequest(BaseModel):
    """Payload for starting a talk animation on VRM clients."""

    audio_path: str
    expression: str = CFG.default_expression
    audio_text: str
    audio_duration: float | None = Field(None, gt=0)
    audio_duraction: float | None = Field(None, gt=0, description="Deprecated typo alias")
    emotion: str | None = None
    emotion_intensity: float | None = Field(None, ge=0.0, le=1.0)
    idle_expression: str | None = Field(None, description="Face to return to after the audio ends.")
    script: list[dict] = Field(
        default_factory=list,
        description=(
            "Timeline of {'type': 'expression'|'animation'|'vfx'|'motion'|'custom', "
            "'name': str, 'at_seconds': float, 'intensity': float|None, "
            "'system': str|None}; 'motion' events also carry 'enabled': bool "
            "(toggle on/off), 'custom' events 'kind': 'clip'|'sequence'. "
            "Replaces the earlier single fields animation_name/animation_delay/"
            "animation_cues - allows multiple expression/animation/VFX events "
            "per response. Only 'animation' entries are enriched with a manifest "
            "here; all other entries are passed through 1:1."
        ),
    )

    lip_sync_cues: list[dict] = Field(
        default_factory=list,
        description="Timed mouth shapes: {'start': s, 'end': s, 'visemes': {name: 0..1}}.",
    )

    @field_validator("expression")
    @classmethod
    def expression_valid(cls, v: str) -> str:
        """Validate expression or fallback to default with a warning."""
        if v not in VALID_EXPRESSIONS:
            logger.warning(
                "[talk] Unknown expression '%s' – falling back to '%s'.", v, CFG.default_expression
            )
            return CFG.default_expression
        return v

    @model_validator(mode="after")
    def resolve_duration(self):
        """Explicitly resolve duration. Fail loud if missing."""
        if self.audio_duration is None:
            if self.audio_duraction is None:
                raise ValueError("audio_duration is required and no valid fallback was provided.")
            logger.warning(
                "[talk] audio_duraction (deprecated typo) used as fallback. duration=%.2f",
                self.audio_duraction,
            )
            self.audio_duration = self.audio_duraction
        return self


class TalkResponse(BaseModel):
    """Explicit response model for /talk endpoint."""

    status: str
    recipients: int
    audio_duration: float
    animations_sent: int = 0


class SetStateRequest(BaseModel):
    """Payload for /set_state - switches the idle/listening/thinking/talking
    state on all connected clients (see IdleAnimationManager)."""

    state: str = Field(..., description="idle | listening | thinking | talking")

    @field_validator("state")
    @classmethod
    def _validate_state(cls, v: str) -> str:
        if v not in VALID_STATES:
            logger.warning("[set_state] Unknown state '%s' - falling back to 'idle'.", v)
            return "idle"
        return v


class SetStateResponse(BaseModel):
    """Explicit response model for /set_state endpoint."""

    status: str
    recipients: int
    state: str


class HealthResponse(BaseModel):
    """Explicit response model for /health endpoint."""

    status: str
    vrm_clients: int
    animation_server: str
    timestamp: float


# ---------------------------------------------------------------------------
# Status page
# ---------------------------------------------------------------------------
STATUS_HTML = """<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><title>VRM Server</title>
<style>body{font-family:sans-serif;background:#111;color:#eee;padding:2rem}
h1{color:#7df}.badge{display:inline-block;background:#2a2;border-radius:4px;
padding:2px 10px;margin-left:8px;font-size:.9em}</style></head>
<body><h1>VRM Trigger Server <span class="badge" id="s">●</span></h1>
<p>VRM clients: <strong id="c">–</strong></p>
<script>
const c=document.getElementById('c'),s=document.getElementById('s');
const ws=new WebSocket(`ws://${location.host}/ws_status`);
ws.onopen=()=>{s.textContent='● LIVE';s.style.background='#2a2'};
ws.onclose=()=>{s.textContent='● OFFLINE';s.style.background='#a22'};
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==='count_update')c.textContent=m.count};
setInterval(()=>{if(ws.readyState===1)ws.send('ping')},20000);
</script></body></html>"""


@app.get("/", response_class=HTMLResponse, include_in_schema=False)
async def root() -> HTMLResponse:
    """Simple status dashboard."""
    return STATUS_HTML


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------
@app.get("/health", tags=["Meta"], response_model=HealthResponse)
async def health() -> HealthResponse:
    """Check server and animation server health."""
    import time

    anim_ok = False
    try:
        async with httpx.AsyncClient(timeout=CFG.anim_health_timeout_s) as client:
            r = await client.get(f"{CFG.anim_server_base}/health")
            anim_ok = r.status_code == 200
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        logger.warning("[health] Animation server health check failed: %s", exc)
        anim_ok = False

    return HealthResponse(
        status="ok",
        vrm_clients=manager.client_count,
        animation_server="ok" if anim_ok else "offline",
        timestamp=time.time(),
    )


# ---------------------------------------------------------------------------
# WebSocket: VRM clients
# ---------------------------------------------------------------------------
@app.websocket("/ws")
async def ws_vrm(ws: WebSocket):
    """Handle VRM client WebSocket connections. Includes heartbeat mechanism.

    A client is kept alive as long as the server can successfully send data
    to it. touch() is called on every successful receive AND every successful
    heartbeat-ping send.
    """
    if not await websocket_authorized(ws):
        return
    await manager.connect(ws)
    try:
        while True:
            try:
                raw = await asyncio.wait_for(ws.receive_text(), timeout=CFG.ws_heartbeat_timeout_s)
                # Client sent something → connection is alive
                await manager.touch(ws)
                if raw == "ping":
                    await ws.send_text("pong")
            except asyncio.TimeoutError:
                # No message from the client within the heartbeat interval.
                # Send a ping to check whether the connection is still alive.
                try:
                    await ws.send_text(json.dumps({"type": "ping"}))
                    # ✅ Send succeeded → connection is alive, update timestamp!
                    await manager.touch(ws)
                except Exception as exc:
                    # ❌ Send failed → connection is dead
                    logger.warning("[ws] Heartbeat ping failed for %s: %s", ws.client, exc, exc_info=True)
                    break
    except WebSocketDisconnect:
        logger.info("[ws] Client disconnected gracefully: %s", ws.client)
    except Exception as exc:
        logger.error("[ws] Unexpected error (%s): %s", ws.client, exc, exc_info=True)
    finally:
        await manager.disconnect(ws)


@app.websocket("/ws_status")
async def ws_status(ws: WebSocket):
    """Handle status monitor WebSocket connections."""
    if not await websocket_authorized(ws):
        return
    await manager.connect_status(ws)
    try:
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text("pong")
    except WebSocketDisconnect:
        logger.debug("[ws_status] Client disconnected.")
    except Exception as exc:
        logger.warning("[ws_status] Unexpected error: %s", exc, exc_info=True)
    finally:
        await manager.disconnect_status(ws)


# ---------------------------------------------------------------------------
# /talk
# ---------------------------------------------------------------------------
@app.post("/talk", tags=["Control"], response_model=TalkResponse, dependencies=[Depends(require_api_key)])
async def talk(req: TalkRequest) -> TalkResponse:
    """Start lip-sync/expression on all VRM clients, including the optional
    animation/expression timeline (req.script, see TalkRequest)."""
    if manager.client_count == 0:
        raise NoClientsError("No VRM clients connected.")

    effective_duration = req.audio_duration

    # For each {"type": "animation", ...} in the script, fetch the matching
    # manifest from the animation server and embed it directly (no second WS
    # roundtrip needed) - unlike before (a single animation_name), the
    # script can now contain multiple animations at different at_seconds.
    enriched_script: list[dict] = []
    animations_sent = 0
    for event in req.script:
        entry = dict(event)
        if entry.get("type") == "animation" and entry.get("name"):
            manifest = await _fetch_animation_manifest(entry["name"])
            entry["manifest"] = manifest
            if manifest is not None:
                animations_sent += 1
        enriched_script.append(entry)

    talk_payload = {
        "type": "start_animation",
        "audio_path": req.audio_path,
        "expression": req.expression,
        "audio_text": req.audio_text,
        "audio_duration": effective_duration,
        "audio_duraction": effective_duration,
        "emotion": req.emotion,
        "emotion_intensity": req.emotion_intensity,
        # Timeline of EXPRESSION/ANIMATION events with pre-computed
        # at_seconds (see chat_server/core.py#generate_and_play) - the
        # client starts a stopwatch at audio start and switches to the
        # respective expression/gesture when at_seconds is reached
        # (client-side implementation is still pending).
        "script": enriched_script,
        "lip_sync_cues": req.lip_sync_cues,
        "idle_expression": req.idle_expression,
    }

    sent = await manager.broadcast(talk_payload)

    return TalkResponse(
        status="sent",
        recipients=sent,
        audio_duration=effective_duration,
        animations_sent=animations_sent,
    )


@app.post("/stop", tags=["Control"], dependencies=[Depends(require_api_key)])
async def stop_speaking() -> dict:
    """Interrupt: every VRM client stops audio, gestures and effects."""
    sent = await manager.broadcast({"type": "stop"})
    return {"status": "sent", "recipients": sent}


class BondUpRequest(BaseModel):
    level: int = Field(..., ge=1, le=5)
    name: str = Field(..., max_length=40)


@app.post("/bond_up", tags=["Control"], dependencies=[Depends(require_api_key)])
async def bond_up(req: BondUpRequest) -> dict:
    """A new relationship level was reached: every VRM client celebrates it."""
    sent = await manager.broadcast({"type": "bond_up", "level": req.level, "name": req.name})
    return {"status": "sent", "recipients": sent}


@app.post(
    "/set_state", tags=["Control"], response_model=SetStateResponse, dependencies=[Depends(require_api_key)]
)
async def set_state(req: SetStateRequest) -> SetStateResponse:
    """Switch the idle/listening/thinking/talking state on all VRM clients
    (client/src/managers/IdleAnimationManager.js).

    Separate from /talk: /talk only controls the talking phase including
    audio/animation; /set_state covers idle/listening/thinking, which occur
    without accompanying audio (e.g. ASR recording running, LLM request
    being processed).
    """
    if manager.client_count == 0:
        raise NoClientsError("No VRM clients connected.")

    sent = await manager.broadcast({"type": "set_state", "state": req.state})
    return SetStateResponse(status="sent", recipients=sent, state=req.state)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    uvicorn.run(
        app,
        host=get_bind_host("VRM_SERVER_HOST", HUB.get_service_host("vrm_server")),
        port=CFG.vrm_server_port,
        reload=False,
        log_level=CFG.log_level.lower(),
    )
