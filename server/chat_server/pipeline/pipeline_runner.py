"""PipelineRunner: message queue, LLM calls and speech output."""

from __future__ import annotations

import asyncio
import logging
import threading
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

from chat_server.bond import Relationship
from chat_server.config import (
    AUDIO_PUBLIC_DIR,
    ChatServerConfig,
)
from chat_server.exceptions import (
    ChatServerError,
    LLMTimeoutError,
    TTSGenerationError,
)
from chat_server.lip_sync import lip_sync_cues_for
from chat_server.models import (
    LLMParsedOutput,
)
from chat_server.mood import Mood
from chat_server.proactive import ProactiveSpeaker
from chat_server.turn import TurnContext
from process.tts_func.tts_client import TTSConfig, compute_wav_duration_s, generate_tts_audio
from process.tts_func.tts_preprocess import prepare_tts_texts
from process.vrm_func.vrm_ping import vrm_stop, vrm_talk

from . import LOGGER_NAME
from .companion import _avatar_connected
from .connections import ConnectionManager
from .processing import process_message

logger = logging.getLogger(LOGGER_NAME)

# ── Max worker threads for blocking operations (LLM, TTS, vision) ────────
_EXECUTOR_MAX_WORKERS = 2


# ── Max number of queued chat jobs (then HTTP 429) ──────────────────────
_DEFAULT_QUEUE_MAX_SIZE = 20


_PROACTIVE_CHECK_S = 30


# ── Pipeline Runner ────────────────────────────────────────────────────────
class PipelineRunner:
    """Encapsulates the global state, the queue and the pipeline methods.

    Initialized as a singleton-like object at app startup and injected via
    the lifespan context.

    Thread safety:
        - The `input_queue` is async-thread-safe.
        - get_llm_response and generate_and_play
          delegate blocking calls to a ThreadPoolExecutor.
        - The asyncio methods themselves are not thread-safe and
          must be called from the event loop.
    """

    def __init__(self) -> None:
        self.config: ChatServerConfig | None = None
        self.tts_config: TTSConfig | None = None
        self.ai_system = None
        self.manager = ConnectionManager()
        self.executor = ThreadPoolExecutor(max_workers=_EXECUTOR_MAX_WORKERS)

        # Central queue for the main chat. Bounded so that a faulty/malicious
        # client cannot flood memory.
        self.input_queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=_DEFAULT_QUEUE_MAX_SIZE)
        self.current_turn: TurnContext | None = None
        self.interrupt_enabled = True
        self.mood: Mood | None = None
        self.mood_base = (0.2, 0.15)  # configured (baseline_valence, step)
        self.bond: Relationship | None = None
        self.proactive = ProactiveSpeaker()  # disabled until configured in startup()
        self.last_latency: dict | None = None

    def enqueue(
        self,
        *,
        text: str,
        source: str,
        msg_id: str,
        emotion: str | None = None,
    ) -> bool:
        """Put a job into the queue without blocking. A running reply is interrupted.

        Returns:
            ``True`` on success, ``False`` if the queue is full.
        """
        try:
            self.input_queue.put_nowait(
                {
                    "text": text,
                    "emotion": emotion,
                    "source": source,
                    "msg_id": msg_id,
                }
            )
            self.proactive.user_active()
            if self.interrupt_enabled:
                self.interrupt()
            return True
        except asyncio.QueueFull:
            logger.warning("[queue] Full (%d) – message %s rejected.", self.input_queue.maxsize, msg_id)
            return False

    def interrupt(self) -> bool:
        """Stop the running reply and silence the avatar.

        Returns:
            True if a reply was still being generated.
        """
        turn = self.current_turn
        busy = turn is not None and not turn.cancelled
        if busy:
            turn.cancel.set()
        # Also sent when idle: without streaming the audio keeps playing after the turn ended.
        # Own thread, because the pipeline's executor may be fully busy.
        url = self.config.vrm_server_url if self.config else None
        if url:
            threading.Thread(target=vrm_stop, args=(url,), daemon=True).start()
        return busy

    def queue_proactive(self, now: datetime) -> bool:
        """Queue a message of Nova's own if the rules allow it right now."""
        if self.bond is not None and not self.bond.allows_proactive():
            return False
        busy = self.current_turn is not None or not self.input_queue.empty()
        if self.ai_system is None or not self.proactive.due(now, busy=busy):
            return False
        self.input_queue.put_nowait(
            {
                "text": self.proactive.instruction(now),
                "emotion": None,
                "source": "proactive",
                "msg_id": uuid.uuid4().hex,
                "internal": True,
            }
        )
        self.proactive.mark_spoken()
        return True

    async def _proactive_loop(self) -> None:
        while True:
            await asyncio.sleep(_PROACTIVE_CHECK_S)
            try:
                # Without a connected avatar nobody would hear it.
                if self.proactive.enabled and await asyncio.to_thread(
                    _avatar_connected, self.config.vrm_server_url
                ):
                    self.queue_proactive(datetime.now())
            except Exception as exc:
                logger.warning("[proactive] Check failed: %s", exc, exc_info=True)

    async def _process_queue(self) -> None:
        """Background task: pulls jobs from the queue sequentially and processes them.

        Prevents race conditions with concurrent ASR inputs by working
        strictly one after another.
        """
        logger.debug("[queue] Worker started, waiting for jobs...")
        while True:
            job = await self.input_queue.get()

            try:
                text = job.get("text", "").strip()
                if not text:
                    logger.warning("[queue] Empty text in job received, skipping.")
                    continue

                source = job.get("source", "unknown")
                msg_id = job.get("msg_id", uuid.uuid4().hex)
                emotion_hint = job.get("emotion")

                internal = bool(job.get("internal"))
                if internal and not self.input_queue.empty():
                    continue  # the user wrote in the meantime

                # Delegate to the actual pipeline
                turn = self.current_turn = TurnContext(msg_id=msg_id, internal=internal)
                if not self.input_queue.empty() and self.interrupt_enabled:
                    turn.cancel.set()  # already superseded by a newer message
                await process_message(
                    text=text, source=source, msg_id=msg_id, emotion_hint=emotion_hint, runner=self
                )
            except Exception as exc:
                logger.error(f"[queue] Unexpected error while processing job: {exc}", exc_info=True)
            finally:
                if self.current_turn is not None:
                    self.last_latency = self.current_turn.latency()
                    logger.info("[latency] %s", self.current_turn.summary())
                    self.current_turn = None
                    self.proactive.turn_finished()
                # Mandatorily mark the queue item as done
                self.input_queue.task_done()

    async def get_llm_response(self, text: str) -> str:
        """Send text (and optional vision context) to the LLM.

        Args:
            text:  User input.

        Returns:
            LLM response text (never empty, fallback text on error).

        Raises:
            LLMTimeoutError: If the LLM exceeds the configured timeout.
            ChatServerError: For other LLM errors.
        """
        loop = asyncio.get_running_loop()

        internal = self.current_turn is not None and self.current_turn.internal

        def _sync_chat() -> str:
            return self.ai_system.chat(text, internal=True) if internal else self.ai_system.chat(text)

        try:
            result = await asyncio.wait_for(
                loop.run_in_executor(self.executor, _sync_chat),
                timeout=self.config.llm_timeout_seconds,
            )
            return result or "I'm sorry, I couldn't generate a response."
        except asyncio.TimeoutError:
            raise LLMTimeoutError("LLM request timed out") from None
        except Exception as exc:
            logger.error(f"[llm] Error: {exc}\n{traceback.format_exc()}")
            raise ChatServerError("LLM error") from exc

    async def get_llm_response_streaming(self, text: str, on_chunk_played=None) -> str:
        """Streaming counterpart to get_llm_response(): runs
        chat_server/streaming.py#run_streaming_turn fully synchronously in
        ONE executor thread (including TTS synthesis + POST /talk per chunk,
        not just the LLM call - unlike get_llm_response()+generate_and_play(),
        which are two separate executor calls). See
        chat_server/config.py#streaming_enabled.

        Args:
            text: User input.
            on_chunk_played: Passed through 1:1 to run_streaming_turn().

        Returns:
            Complete raw response text (for the RAW-RESPONSE log line,
            parity with the non-streaming path).

        Raises:
            LLMTimeoutError, ChatServerError: same as get_llm_response().
        """
        from chat_server.streaming import run_streaming_turn

        loop = asyncio.get_running_loop()

        def _sync_stream() -> str:
            return run_streaming_turn(
                self.ai_system,
                text,
                tts_config=self.tts_config,
                vrm_server_url=self.config.vrm_server_url,
                default_expression=self.config.vrm_default_expression,
                audio_public_dir=AUDIO_PUBLIC_DIR,
                on_chunk_played=on_chunk_played,
                turn=self.current_turn,
                make_cues=lambda path, chunk: lip_sync_cues_for(path, chunk, self.config),
            )

        try:
            result = await asyncio.wait_for(
                loop.run_in_executor(self.executor, _sync_stream),
                # No single LLM timeout as in get_llm_response() - here
                # LLM+TTS+VRM run for the ENTIRE response in one go, and the
                # duration additionally depends on the number of sentences.
                # A generous multiplier on the configured LLM timeout instead
                # of a separate new config value.
                timeout=(self.config.llm_timeout_seconds or 30) * 4,
            )
            return result or "I'm sorry, I couldn't generate a response."
        except asyncio.TimeoutError:
            raise LLMTimeoutError("Streaming request timed out") from None
        except Exception as exc:
            logger.error(f"[stream] Error: {exc}\n{traceback.format_exc()}")
            raise ChatServerError("Streaming error") from exc

    async def generate_and_play(self, parsed: LLMParsedOutput) -> None:
        """Generate TTS audio and drive the VRM avatar.

        Audio is stored directly in AUDIO_PUBLIC_DIR
        (= <PROJECT_ROOT>/audio/), since the VRM server (port 8000)
        serves exactly this directory as its static audio folder.
        The relative path ``audio/<filename>.wav`` is passed to the
        VRM server via POST /talk.

        Args:
            parsed: Parsed LLM output with speak text, expression and
                    optional animation information.

        Raises:
            TTSGenerationError: If TTS is not configured, the audio file
                was not created, or the duration is invalid.
        """
        if not self.tts_config:
            raise TTSGenerationError("TTS is not configured or failed validation at startup.")

        uid = uuid.uuid4().hex
        filename = f"output_{uid}.wav"
        output_wav_path = AUDIO_PUBLIC_DIR / filename
        public_audio_path = f"audio/{filename}"

        AUDIO_PUBLIC_DIR.mkdir(parents=True, exist_ok=True)

        loop = asyncio.get_running_loop()

        # spoken_text: clean, for subtitles/lip-sync (VRM server).
        # tts_input:   additionally with Drama-3 stage directions/word tags.
        spoken_text, tts_input = prepare_tts_texts(parsed.speak_text, parsed.tts_text)

        if not spoken_text or not spoken_text.strip():
            raise TTSGenerationError(
                "Text was completely removed by the TTS cleanup "
                "(e.g. bracket content only) – TTS generation skipped."
            )

        await loop.run_in_executor(
            self.executor,
            lambda: generate_tts_audio(
                tts_input,
                output_wav_path,
                config=self.tts_config,
                emotion=parsed.emotion,
                emotion_intensity=parsed.emotion_intensity,
            ),
        )

        if not output_wav_path.exists():
            raise TTSGenerationError(f"TTS output file not created: {output_wav_path}")

        duration_s: float = await loop.run_in_executor(
            self.executor,
            lambda: compute_wav_duration_s(output_wav_path),
        )

        if duration_s <= 0:
            raise TTSGenerationError(f"Invalid audio duration ({duration_s}s) for {filename}")

        vrm_endpoint = self.config.vrm_server_url.rstrip("/") + "/talk"

        # Convert percentage positions (text-relative, see
        # utils.parse_llm_output) into seconds - only possible here, since
        # only here is the actual audio length known ("screenplay" approach:
        # text is 100 chars long, tag at 65% -> with 10s audio it switches at
        # 6.5s). The client receives ready-made second values and no longer
        # has to calculate anything itself.
        script_seconds = [ev.to_payload(round((ev.percent / 100.0) * duration_s, 3)) for ev in parsed.script]

        turn = self.current_turn
        if turn is not None and turn.cancelled:  # interrupted while the audio was generated
            return
        cues = await loop.run_in_executor(
            self.executor,
            lambda: lip_sync_cues_for(output_wav_path, spoken_text, self.config),
        )
        if turn is not None and turn.cancelled:  # interrupted while the cues were generated
            return
        idle = {"idle_expression": turn.idle_expression} if turn and turn.idle_expression else {}
        await loop.run_in_executor(
            self.executor,
            lambda: vrm_talk(
                public_audio_path,
                parsed.expression,
                spoken_text,
                duration_s,
                emotion=parsed.emotion,
                emotion_intensity=parsed.emotion_intensity,
                script=script_seconds,
                lip_sync_cues=cues,
                endpoint=vrm_endpoint,
                **idle,
            ),
        )
        logger.info(
            f"[audio] Played: {filename} ({duration_s:.2f}s), "
            f"expression={parsed.expression}, script_events={len(script_seconds)}"
        )
