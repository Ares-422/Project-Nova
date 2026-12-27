"""chat_server.core – FastAPI app, endpoints and pipeline orchestration.

This module holds the app, its endpoints and the startup/shutdown lifecycle.
The pipeline itself lives in the ``pipeline`` package:
- pipeline_runner: PipelineRunner (queue, LLM calls, speech output).
- processing: one queued message from LLM request to playback.
- companion: mood, relationship level and proactive setup.
- connections: ConnectionManager (WebSocket clients).
- reply_log: log output around one reply.

Flow of a message:
    POST /message -> queue
        -> queue_worker pulls a job
        1. LLM (text generation)
        2. Parse (expression, emotion, animation from LLM output)
        3. TTS + VRM (generate audio -> drive avatar)
    WS broadcasts at every step.
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from chat_server.config import (
    AUDIO_PUBLIC_DIR,
    load_config,
)
from chat_server.exceptions import (
    ChatServerError,
)
from chat_server.memory_routes import build_memory_router
from chat_server.models import (
    MessageRequest,
    MessageResponse,
)
from chat_server.utils import (
    cleanup_audio,
)
from config_hub.main_chat import flatten_main_chat
from config_hub.security import (
    DEFAULT_CORS_ORIGINS,
    require_api_key,
    websocket_authorized,
)
from process.llm_funcs.shared.console import full_output, panel
from process.tts_func.tts_client import TTSConfig

from .pipeline.companion import (  # noqa: F401 - part of this module's interface
    _apply_bond,
    _setup_companion,
    _update_companion,
)
from .pipeline.pipeline_runner import (
    PipelineRunner,
)

__all__ = ["app"]

logger = logging.getLogger(__name__)


def _log_ready(seconds: float) -> None:
    """Summary after startup: what is running and what is switched off."""
    ai_client = getattr(runner.ai_system, "ai_client", None) or getattr(runner.ai_system, "client", None)
    model = getattr(ai_client, "model_name", None)
    provider = getattr(ai_client, "provider", None)
    llm = (
        "unavailable"
        if runner.ai_system is None
        else " · ".join(str(x) for x in (provider, model) if x) or "ready"
    )
    logger.info(
        "[startup] %s",
        panel(
            f"Ready in {seconds:.2f}s",
            [
                ("LLM", llm),
                ("TTS", runner.tts_config.server_url if runner.tts_config else "off"),
                ("Streaming", "on" if getattr(runner.config, "streaming_enabled", False) else "off"),
                ("Full output", "on" if full_output() else "off (set NOVA_LOG_FULL=1)"),
            ],
        ),
    )


# ── FastAPI App ────────────────────────────────────────────────────────────
runner = PipelineRunner()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifespan context: runs startup before and shutdown after serving."""
    await startup()
    yield
    await shutdown()


app = FastAPI(title="Chat Server", version="2.1.0", lifespan=lifespan)


def _cors_origins() -> list[str]:
    """CORS allowlist from main_chat.yaml (``cors_origins``) or local defaults."""
    try:
        from config_hub.config_hub import HUB

        cfg = HUB.load_yaml_config("main_chat.yaml", env_var="MAIN_CHAT_CONFIG_PATH")
        origins = flatten_main_chat(cfg).get("cors_origins")
        if isinstance(origins, list) and origins:
            return [str(o) for o in origins]
    except Exception as exc:  # config errors must not prevent startup
        logger.warning("[cors] main_chat.yaml not readable, using defaults: %s", exc, exc_info=True)
    return list(DEFAULT_CORS_ORIGINS)


app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "X-API-Key"],
)


# ── Startup / Shutdown ─────────────────────────────────────────────────────
async def startup() -> None:
    """Initialize all subsystems sequentially following the fail-fast principle.

    Order:
        1. Load ChatServerConfig.
        2. Initialize the LLM system.
        2b. Validate and inject the TTS configuration.
        3. Ensure audio directories exist.
        4. Start the queue worker.

    On critical errors in step 1 the startup aborts.
    TTS errors are logged; the server starts without this feature.
    """
    startup_t0 = time.perf_counter()
    logger.info("[startup] Starting …")

    # 1. Config
    try:
        runner.config = load_config()
    except ChatServerError as exc:
        logger.critical(f"[startup] Configuration failed: {exc}")
        return

    # 2. LLM
    try:
        llm_t0 = time.perf_counter()
        logger.debug("[startup] LLM step: initializing AI system")

        from config_hub.config_hub import HUB
        from process.llm_funcs.cli.llm_scr import get_ai_system
        from process.llm_funcs.shared.models import SystemConfigs

        char_cfg = HUB.load_yaml_config("character_config.yaml", env_var="CHARACTER_CONFIG_PATH") or {}
        sys_cfg = HUB.load_yaml_config("llm_system_config.yaml", env_var="LLM_SYSTEM_CONFIG_PATH") or {}

        system_configs = SystemConfigs(
            char_config=char_cfg,
            system_config=sys_cfg,
            project_root=str(HUB.project_root),
        )

        runner.ai_system = get_ai_system(system_configs=system_configs)
        logger.info(f"[startup] LLM system ready in {time.perf_counter() - llm_t0:.2f}s")

        # 2b. TTS
        logger.debug("[startup] TTS step: validating configuration")
        try:
            tts_file_cfg = HUB.load_yaml_config("tts_config.yaml", env_var="TTS_CONFIG_PATH") or {}
            tts_client_cfg = tts_file_cfg.get("tts_client_config") or char_cfg.get("tts_client_config") or {}

            ref_audio_path = Path(tts_client_cfg.get("ref_audio_path", ""))
            if not ref_audio_path.is_absolute():
                ref_audio_path = Path(HUB.project_root) / ref_audio_path

            runner.tts_config = TTSConfig(
                server_url=runner.config.tts_server_url or tts_client_cfg.get("server_url", ""),
                ref_audio_path=ref_audio_path,
                prompt_text=tts_client_cfg.get("prompt_text", ""),
                prompt_lang=tts_client_cfg.get("prompt_lang", "en"),
                text_lang=runner.config.tts_language or tts_client_cfg.get("text_lang", "en"),
                model=tts_client_cfg.get("model", "drama-3"),
                api_format=tts_client_cfg.get("api_format", "audiocpp"),
                output_gain_db=tts_client_cfg.get("output_gain_db", 0.0),
                top_k=tts_client_cfg.get("top_k", 4097),
                stream_chunk_size=tts_client_cfg.get("stream_chunk_size", 8192),
                emotion_directions=bool(tts_client_cfg.get("emotion_directions", True)),
                max_retries=tts_client_cfg.get("max_retries", 0),
                retry_delay_s=tts_client_cfg.get("retry_delay", 1.0),
                health_check_timeout_s=tts_client_cfg.get("health_check_timeout", 2.0),
            )
            logger.debug("[startup] TTS configuration valid.")

        except Exception as exc:
            runner.tts_config = None
            logger.critical(f"[startup] TTS Config Invalid – TTS deactivated! Reason: {exc}", exc_info=True)

    except Exception as exc:
        logger.error(f"[startup] LLM/TTS init failed: {exc}", exc_info=True)

    # 3. Audio directories
    AUDIO_PUBLIC_DIR.mkdir(parents=True, exist_ok=True)

    # 4. Start the queue worker as a background task
    runner.queue_task = asyncio.create_task(runner._process_queue())
    try:
        _setup_companion(runner)
        runner.proactive_task = asyncio.create_task(runner._proactive_loop())
    except (TypeError, ValueError, KeyError, IndexError) as exc:
        logger.error("[startup] mood/proactive settings invalid, feature off: %s", exc)

    _log_ready(time.perf_counter() - startup_t0)


async def shutdown() -> None:
    """Release resources and shut down background threads cleanly."""
    try:
        from process.llm_funcs.cli.llm_scr import close_ai_system

        close_ai_system()
    except Exception as exc:
        logger.warning(f"[shutdown] Error while closing the LLM system: {exc}", exc_info=True)

    runner.executor.shutdown(wait=False)
    cleanup_audio()
    logger.info("[shutdown] Chat server shut down")


# ── Endpoints ──────────────────────────────────────────────────────────────
@app.post("/message", response_model=MessageResponse, dependencies=[Depends(require_api_key)])
async def receive_message(req: MessageRequest) -> MessageResponse:
    """Receives a chat message and puts it into the queue.

    The endpoint responds immediately ('ok'); the actual processing
    happens asynchronously and strictly sequentially in the queue worker.

    Args:
        req: Incoming message with text and source.

    Returns:
        MessageResponse with status ``'ok'`` and a unique message ID.

    Raises:
        HTTPException: 400 if ``text`` is empty, 429 if the queue is full.
    """
    if not req.text or not req.text.strip():
        raise HTTPException(status_code=400, detail="Empty message text")

    msg_id = uuid.uuid4().hex

    if not runner.enqueue(text=req.text.strip(), source=req.source, msg_id=msg_id):
        raise HTTPException(
            status_code=429,
            detail="Message queue is full, please retry shortly",
            headers={"Retry-After": "5"},
        )

    return MessageResponse(status="ok", message_id=msg_id)


class BondRequest(BaseModel):
    """Set the relationship level by hand (testing, reset to 1)."""

    level: int = Field(..., ge=1, le=5)


@app.get("/bond", dependencies=[Depends(require_api_key)])
async def get_bond() -> dict:
    if runner.bond is None:
        return {"enabled": False}
    return {
        "enabled": True,
        **runner.bond.snapshot(),
        "mood": runner.mood.snapshot() if runner.mood else None,
    }


@app.post("/bond", dependencies=[Depends(require_api_key)])
async def set_bond(req: BondRequest) -> dict:
    if runner.bond is None:
        raise HTTPException(status_code=409, detail="Relationship system is disabled")
    runner.bond.set_level(req.level)
    _apply_bond(runner)
    return await get_bond()


@app.post("/interrupt", dependencies=[Depends(require_api_key)])
async def interrupt_reply() -> dict:
    """Stop the current reply without sending a new message."""
    return {"status": "ok", "was_busy": runner.interrupt()}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    """WebSocket endpoint for bidirectional communication with the client.

    Expects JSON messages with ``text`` and an optional ``source`` field.
    Sends pipeline events (processing_start, llm_done, tts_done, done …)
    to all connected clients. Further requests are queued.

    Args:
        ws: Incoming WebSocket connection.
    """
    if not await websocket_authorized(ws):
        return
    await runner.manager.connect(ws)
    try:
        while True:
            data = await ws.receive_json()
            text = str(data.get("text", "")).strip()
            source = data.get("source", "ws_client")
            if text:
                msg_id = uuid.uuid4().hex
                if runner.enqueue(text=text, source=source, msg_id=msg_id):
                    await ws.send_json({"event": "accepted", "id": msg_id})
                else:
                    await ws.send_json({"event": "rejected", "id": msg_id, "reason": "queue_full"})
    except WebSocketDisconnect:
        runner.manager.disconnect(ws)
    except Exception as exc:
        logger.error(f"[ws] Unexpected error: {exc}", exc_info=True)
        runner.manager.disconnect(ws)


app.include_router(
    build_memory_router(
        lambda: getattr(runner.ai_system, "memory_session", None) if runner.ai_system else None
    )
)


@app.get("/status")
async def get_status() -> dict:
    """Return the current server status and memory statistics."""
    mem_stats: dict = {}
    if runner.ai_system:
        try:
            mem_stats = runner.ai_system.get_memory_stats()
        except Exception as exc:
            logger.warning(f"[status] Could not load memory stats: {exc}", exc_info=True)

    return {
        "status": "running",
        "waifu_name": runner.config.waifu_name if runner.config else "N/A",
        "tts_enabled": runner.tts_config is not None,
        "ws_clients": len(runner.manager.active),
        "queue_size": runner.input_queue.qsize(),  # useful for monitoring
        "latency": runner.last_latency,
        "mood": runner.mood.snapshot() if runner.mood else None,
        "bond": runner.bond.snapshot() if runner.bond else None,
        "memory": mem_stats,
    }


@app.delete("/audio/cleanup", dependencies=[Depends(require_api_key)])
async def cleanup_audio_endpoint() -> dict:
    """Delete all temporary audio files from the audio directories.

    Returns:
        Dict with ``status`` and the number of deleted files (``deleted_files``).
    """
    loop = asyncio.get_running_loop()
    deleted = await loop.run_in_executor(None, cleanup_audio)
    return {"status": "ok", "deleted_files": deleted}
