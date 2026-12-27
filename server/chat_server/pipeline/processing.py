"""Handles one queued message from the LLM request to playback."""

from __future__ import annotations

import asyncio
import logging
import time
from typing import TYPE_CHECKING

from chat_server.exceptions import (
    ChatServerError,
    LLMTimeoutError,
    TTSGenerationError,
)
from chat_server.models import (
    ScriptEvent,
)
from chat_server.turn import TurnContext
from chat_server.utils import (
    choose_fallback_animation,
    parse_llm_output,
    prune_audio,
)
from process.llm_funcs.shared.console import FILE_ONLY
from process.tts_func.exceptions import TTSConnectionError
from process.vrm_func.vrm_ping import vrm_set_state

from . import LOGGER_NAME
from .companion import _update_companion
from .reply_log import _log_api_request, _log_reply, _shorten

if TYPE_CHECKING:
    from .pipeline_runner import PipelineRunner


logger = logging.getLogger(LOGGER_NAME)


# ── Pipeline ───────────────────────────────────────────────────────────────
async def process_message(
    text: str,
    source: str,
    msg_id: str,
    emotion_hint: str | None = None,
    *,
    runner: PipelineRunner,
) -> None:
    """Run the full message processing pipeline.

    Called ONLY by the queue worker now, no longer directly from endpoints!

    Steps: vision -> LLM -> parse -> TTS + VRM.
    Sends WebSocket events to connected clients at every step.

    Args:
        text:           User input (already trimmed).
        source:         Origin identifier (e.g. ``'asr_client'``, ``'ws_client'``).
        msg_id:         Unique message ID for correlation in logs and WS events.
        emotion_hint:   Optional emotion hint from the queue (e.g. from ASR).
        runner:         Reference to the PipelineRunner (dependency injection).
    """
    r = runner
    t0 = time.time()
    cfg = r.config
    mgr = r.manager

    turn = r.current_turn or TurnContext(msg_id=msg_id)
    if turn.internal:
        source, shown = "proactive", ""  # the instruction is not something the user said
    else:
        shown = text
    if r.mood is not None:
        turn.idle_expression = r.mood.idle_expression()

    await mgr.broadcast({"event": "processing_start", "id": msg_id, "source": source, "text": shown})
    logger.info("[chat] ▶ %s  %s: %s", msg_id, source, _shorten(text))

    # As soon as the pipeline takes on a request, the state switches from
    # 'listening' (ASR recording, if that was the source) to 'thinking' -
    # regardless of the source, since EVERY incoming message is processed
    # from here on (see IdleAnimationManager states).
    loop = asyncio.get_running_loop()
    loop.run_in_executor(r.executor, vrm_set_state, "thinking")

    if cfg.streaming_enabled:
        # ── Streaming path (idea from riko_project, see chat_server/streaming.py) ──
        # Replaces steps 2-4 completely: LLM tokens are chunked by sentence,
        # TTS+VRM run PER CHUNK instead of only after the complete response.
        # Note: already spoken sentences cannot be taken back - a later review/
        # regeneration of the response is therefore fundamentally impossible in
        # streaming mode.
        if r.tts_config is None:
            logger.warning(
                f"[{msg_id}] streaming_enabled=true, but TTS not configured - "
                "falling back to the non-streaming path for this turn."
            )
        else:
            playback_started = False

            def _mark_played(_chunk_text, _parsed) -> None:
                nonlocal playback_started
                playback_started = True

            await mgr.broadcast({"event": "llm_start", "id": msg_id})
            try:
                llm_output = await r.get_llm_response_streaming(text, on_chunk_played=_mark_played)
                _log_api_request(msg_id, r.ai_system)
                logger.info(f"[{msg_id}] RAW-RESPONSE (streamed):\n{llm_output}", extra=FILE_ONLY)
                _log_reply(msg_id, llm_output, cfg.waifu_name)
                await _update_companion(r, llm_output, internal=turn.internal)
                await mgr.broadcast({"event": "llm_done", "id": msg_id, "response": llm_output})
                await mgr.broadcast({"event": "tts_done", "id": msg_id})
            except LLMTimeoutError:
                await mgr.broadcast(
                    {"event": "tts_error", "id": msg_id, "detail": "Streaming request timed out"}
                )
            except ChatServerError as exc:
                logger.error(f"[{msg_id}] Streaming pipeline error: {exc}")
                await mgr.broadcast({"event": "tts_error", "id": msg_id, "detail": "Internal server error"})
            finally:
                if not playback_started:
                    # As in the non-streaming path (see below,
                    # "if not playback_started"): without at least ONE
                    # successfully sent /talk the client would otherwise get
                    # stuck permanently in the 'thinking' state.
                    loop.run_in_executor(r.executor, vrm_set_state, "idle")
                elapsed = time.time() - t0
                await mgr.broadcast(
                    {"event": "done", "id": msg_id, "elapsed": round(elapsed, 2), "latency": turn.latency()}
                )
                logger.info("[chat] ✓ %s  done in %.2fs (streaming)", msg_id, elapsed)
            return

    # ── Existing non-streaming path ─────────────────────────────────────────
    # 2. LLM
    await mgr.broadcast({"event": "llm_start", "id": msg_id})
    try:
        llm_output = await r.get_llm_response(text)
    except LLMTimeoutError:
        llm_output = "I'm sorry, my response timed out. Please try again."
    except ChatServerError:
        llm_output = "I'm experiencing some technical difficulties. Please try again."

    turn.mark_text()
    _log_api_request(msg_id, r.ai_system)

    _log_reply(msg_id, llm_output, cfg.waifu_name)
    if turn.cancelled:  # a newer message arrived while the model was still writing
        loop.run_in_executor(r.executor, vrm_set_state, "idle")
        await mgr.broadcast(
            {"event": "done", "id": msg_id, "elapsed": round(time.time() - t0, 2), "latency": turn.latency()}
        )
        return
    await _update_companion(r, llm_output, internal=turn.internal)

    await mgr.broadcast({"event": "llm_done", "id": msg_id, "response": llm_output})

    # 3. Parse
    known_animations = getattr(r.ai_system, "_animation_names", []) if r.ai_system else []
    embedder = r.ai_system.get_embedder() if r.ai_system is not None else None
    vfx_catalog = (
        r.ai_system.get_vfx_catalog()
        if r.ai_system is not None and hasattr(r.ai_system, "get_vfx_catalog")
        else None
    )

    get_motion_config = getattr(r.ai_system, "get_motion_config", None)
    get_custom_catalog = getattr(r.ai_system, "get_custom_catalog", None)

    # BEAT mode (POC, character_files/modules/beats.yaml): the LLM only writes [BEAT:word];
    # VFX/MOTION/CUSTOM tags are off, the Choreographer expands the beats afterwards
    # (see chat_server/choreographer.py).
    get_beat_mode = getattr(r.ai_system, "get_beat_mode", None)
    beat_mode = get_beat_mode() if callable(get_beat_mode) else None
    real_custom_catalog = get_custom_catalog() if callable(get_custom_catalog) else None

    parsed = parse_llm_output(
        llm_output,
        known_animations=known_animations,
        embedder=embedder,
        vfx_catalog=None if beat_mode else vfx_catalog,
        motion_config=None if beat_mode else (get_motion_config() if callable(get_motion_config) else None),
        custom_catalog=None if beat_mode else real_custom_catalog,
        beat_config=beat_mode[0] if beat_mode else None,
    )
    if beat_mode:
        beat_mode[1].apply(
            parsed, vfx_catalog=vfx_catalog, custom_catalog=real_custom_catalog, embedder=embedder
        )

    if not parsed.expression.strip():
        parsed.expression = cfg.vrm_default_expression

    # Fallback: if the LLM set no [ANIMATION:...] tag at all, optionally
    # insert ONE fallback animation at position 0% (analogous to the earlier
    # behavior with parsed.animation_name, now as a script event instead of
    # its own field - see chat_server/models.py#ScriptEvent).
    if not beat_mode and not any(ev.kind == "animation" for ev in parsed.script):
        fallback_name = cfg.vrm_fallback_animation
        if not fallback_name and known_animations:
            fallback_name = choose_fallback_animation(parsed.expression, known_animations)
        if fallback_name:
            parsed.script.append(ScriptEvent(kind="animation", name=fallback_name, percent=0.0))

    # 4. TTS + VRM
    playback_started = False
    if parsed.speak_text and parsed.speak_text.strip():
        await mgr.broadcast({"event": "tts_start", "id": msg_id})
        try:
            await r.generate_and_play(parsed)
            await mgr.broadcast({"event": "tts_done", "id": msg_id})
            playback_started = not turn.cancelled
            if playback_started:
                turn.mark_audio()
        except (ConnectionError, TTSConnectionError) as exc:
            # Explicitly catch network errors (TTS/VRM server unreachable)
            logger.error(f"[{msg_id}] TTS/VRM Connection Error: {exc}")
            await mgr.broadcast({"event": "tts_error", "id": msg_id, "detail": "TTS/VRM Server offline"})
        except TTSGenerationError as exc:
            logger.error(f"[{msg_id}] TTS Generation Error: {exc}")
            await mgr.broadcast({"event": "tts_error", "id": msg_id, "detail": str(exc)})
        except Exception as exc:
            logger.error(f"[{msg_id}] TTS/VRM unexpected error: {exc}", exc_info=True)
            await mgr.broadcast({"event": "tts_error", "id": msg_id, "detail": "Internal server error"})
    else:
        logger.warning(f"[{msg_id}] Empty speak_text, skipping TTS")

    if not playback_started:
        # No /talk was sent successfully -> the client NEVER switched to
        # 'talking' itself and would otherwise get stuck permanently in the
        # 'thinking' state. On successful playback, the client instead takes
        # over the talking->idle transition after the audio ends (see
        # app.js#_handleStartAnimation) - a server-side idle here would
        # otherwise race with the just-started 'talking' state.
        loop.run_in_executor(r.executor, vrm_set_state, "idle")

    elapsed = time.time() - t0
    await mgr.broadcast(
        {"event": "done", "id": msg_id, "elapsed": round(elapsed, 2), "latency": turn.latency()}
    )
    logger.info("[chat] ✓ %s  done in %.2fs", msg_id, elapsed)

    # Automatically cap old TTS files (by age/count) so audio/ does not grow.
    await loop.run_in_executor(None, prune_audio)
