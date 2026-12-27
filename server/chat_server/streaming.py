"""chat_server.streaming – chunk-by-chunk TTS+VRM instead of waiting for the
complete LLM response.

For the streaming path (chat_server/config.py: streaming_enabled) replaces the
previous "first wait for ai_system.chat() to complete, then ONE TTS pass for
the whole text, then ONE POST /talk with a pre-computed at_seconds timeline"
(core.py#generate_and_play) with: "for each sentence-complete chunk immediately
do TTS + POST /talk with at_seconds=0 (the event sits at the start of the
chunk) - no need to predict the audio length, no dependency on the not-yet-built
client-side at_seconds timeline (see process/vrm_func/vrm_ping.py#vrm_talk
docstring)."

Runs fully SYNCHRONOUSLY in a single executor thread (see
chat_server/core.py#get_llm_response_streaming) - just like the previous
_sync_chat pattern. Between chunks it sleeps for as long as the just-sent audio
takes (+ a small buffer) - idea from
riko_project/server/playback/playback.py (OrderedPlaybackWorker), here without
its own queue/thread, since everything already runs sequentially in this one
thread.
"""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import Callable
from pathlib import Path

from chat_server.models import LLMParsedOutput, ScriptEvent
from chat_server.turn import TurnContext
from chat_server.utils import parse_llm_output
from process.tts_func.tts_client import TTSConfig, compute_wav_duration_s, generate_tts_audio
from process.tts_func.tts_preprocess import prepare_tts_texts
from process.vrm_func.vrm_ping import vrm_talk

logger = logging.getLogger(__name__)

# Small safety gap between two chunks so the VRM frontend can let the
# previous expression/gesture "fade out" cleanly before the next one starts -
# value taken 1:1 from riko_project
# (server/playback/playback.py: PAUSE_AFTER_EMOTE_S).
_INTER_CHUNK_PAD_S = 0.10


def run_streaming_turn(
    ai_system,
    user_input: str,
    *,
    tts_config: TTSConfig,
    vrm_server_url: str,
    default_expression: str,
    audio_public_dir: Path,
    on_chunk_played: Callable[[str, LLMParsedOutput], None] | None = None,
    turn: TurnContext | None = None,
    make_cues: Callable[[Path, str], list[dict]] | None = None,
) -> str:
    """Run ONE complete streaming turn synchronously (intended for
    run_in_executor - see chat_server/core.py#get_llm_response_streaming).

    Args:
        ai_system: AISystem instance (needs chat_streaming(), see
            process/llm_funcs/core/streaming_chat_loop.py).
        user_input: Raw user input.
        tts_config: As in generate_and_play() - previously validated TTSConfig.
        vrm_server_url: Base URL of the VRM server (ChatServerConfig.vrm_server_url).
        default_expression: Fallback if a chunk carries no EXPRESSION tag at all
            AND no previous expression was set yet in this turn.
        audio_public_dir: As AUDIO_PUBLIC_DIR in core.py.
        make_cues: Optional lip-sync cue generator, called with (wav path, spoken text).
        on_chunk_played: Optional callback (chunk_text, parsed) AFTER each sent
            chunk - e.g. for WS progress events. Exceptions from it are
            fail-soft (see streaming_chat_loop.py#chat_streaming).

    Returns:
        Complete raw response text (for logging/CLI parity with the previous
        "RAW-RESPONSE" log in core.py).
    """
    known_animations = getattr(ai_system, "_animation_names", []) or []
    get_embedder = getattr(ai_system, "get_embedder", None)
    embedder = get_embedder() if callable(get_embedder) else None
    get_vfx_catalog = getattr(ai_system, "get_vfx_catalog", None)
    vfx_catalog = get_vfx_catalog() if callable(get_vfx_catalog) else None
    get_motion_config = getattr(ai_system, "get_motion_config", None)
    motion_config = get_motion_config() if callable(get_motion_config) else None
    get_custom_catalog = getattr(ai_system, "get_custom_catalog", None)
    custom_catalog = get_custom_catalog() if callable(get_custom_catalog) else None
    # BEAT mode (POC): see core.py. VFX/MOTION/CUSTOM tags are off, the Choreographer expands [BEAT:x].
    get_beat_mode = getattr(ai_system, "get_beat_mode", None)
    beat_mode = get_beat_mode() if callable(get_beat_mode) else None

    audio_public_dir.mkdir(parents=True, exist_ok=True)
    vrm_endpoint = vrm_server_url.rstrip("/") + "/talk"

    # State carried across chunks - see the module docstring of
    # streaming_chat_loop.py: [EMOTION:] is "TTS-wide" (once per response),
    # [EXPRESSION:] holds "until the next tag" - so both must persist beyond
    # the chunk in which they actually appeared, otherwise every tag-less
    # subsequent chunk would incorrectly fall back to "neutral"/no emotion
    # (parse_llm_output() only knows the respective chunk, not the previous
    # ones).
    state = {"expression": default_expression, "emotion": None, "emotion_intensity": None}
    any_animation_sent = False
    # [MOTION:...] toggles: which motions are currently on. Shared by all chunks of this
    # response, so a tag in chunk 2 can switch off what chunk 1 switched on.
    motion_on: dict = {}

    spoken: list[str] = []

    def _interrupted() -> bool:
        return turn is not None and turn.cancelled

    def _play_chunk(chunk_text: str) -> None:
        nonlocal any_animation_sent
        if _interrupted():
            return
        if turn is not None:
            turn.mark_text()
        # Motions that were still on when this chunk began (see motion_on above).
        motions_carried = [name for name, on in motion_on.items() if on]
        parsed: LLMParsedOutput = parse_llm_output(
            chunk_text,
            known_animations=known_animations,
            embedder=embedder,
            vfx_catalog=None if beat_mode else vfx_catalog,
            motion_config=None if beat_mode else motion_config,
            motion_state=motion_on,
            custom_catalog=None if beat_mode else custom_catalog,
            beat_config=beat_mode[0] if beat_mode else None,
        )
        # Every chunk is its own start_animation and the client switches all motions off when
        # a new one starts. Switch the carried-over ones on again at the chunk start, so a
        # motion that spans a chunk boundary keeps running.
        parsed.script[:0] = [
            ScriptEvent(kind="motion", name=name, percent=0.0, enabled=True) for name in motions_carried
        ]

        if any(ev.kind == "expression" for ev in parsed.script):
            state["expression"] = parsed.expression
        else:
            parsed.expression = state["expression"]

        if parsed.emotion is not None:
            state["emotion"] = parsed.emotion
            state["emotion_intensity"] = parsed.emotion_intensity
        else:
            parsed.emotion = state["emotion"]
            parsed.emotion_intensity = state["emotion_intensity"]

        if beat_mode and parsed.speak_text and parsed.speak_text.strip():
            beat_mode[1].apply(
                parsed, vfx_catalog=vfx_catalog, custom_catalog=custom_catalog, embedder=embedder
            )

        if any(ev.kind == "animation" for ev in parsed.script):
            any_animation_sent = True

        if not parsed.speak_text or not parsed.speak_text.strip():
            # Chunk consisted only of tags (e.g. a single [EMOTION:...]
            # right at the start) - nothing to speak, but the state above
            # was already updated anyway, for the next chunk.
            return

        # spoken_text: clean (subtitles/lip-sync), tts_input: with Drama-3 cues.
        spoken_text, tts_input = prepare_tts_texts(parsed.speak_text, parsed.tts_text)
        if not spoken_text or not spoken_text.strip():
            return

        uid = uuid.uuid4().hex
        filename = f"output_{uid}.wav"
        output_wav_path = audio_public_dir / filename
        public_audio_path = f"audio/{filename}"

        if _interrupted():
            return
        tts_started = time.monotonic()
        generate_tts_audio(
            tts_input,
            output_wav_path,
            config=tts_config,
            emotion=parsed.emotion,
            emotion_intensity=parsed.emotion_intensity,
        )
        if turn is not None:
            turn.tts_times.append(time.monotonic() - tts_started)
        if _interrupted():  # TTS cannot be aborted midway: drop its result instead
            return
        if not output_wav_path.exists():
            logger.warning(f"[stream][tts] Audio not created for chunk: {spoken_text[:60]!r}")
            return

        duration_s = compute_wav_duration_s(output_wav_path)
        if duration_s <= 0:
            logger.warning(f"[stream][tts] Invalid audio duration ({duration_s}s) for {filename}")
            return

        # at_seconds=0.0 for all events of this chunk: the event sits at the
        # start of the chunk, no percent/seconds conversion needed (unlike
        # generate_and_play() with the ONE large response) - see docstring.
        # MOTION toggles and CUSTOM animations keep their position inside the chunk: a chunk
        # can contain "on ... off" of the same motion, and both at 0.0 s would cancel out.
        script_seconds = [
            ev.to_payload(
                round((ev.percent / 100.0) * duration_s, 3)
                if ev.kind in ("motion", "custom")
                or str(ev.raw or "").startswith("beat:")
                or ev.kind == "pose"
                else 0.0
            )
            for ev in parsed.script
        ]

        cues = make_cues(output_wav_path, spoken_text) if make_cues else []
        if _interrupted():
            return
        vrm_talk(
            public_audio_path,
            parsed.expression,
            spoken_text,
            duration_s,
            emotion=parsed.emotion,
            emotion_intensity=parsed.emotion_intensity,
            script=script_seconds,
            lip_sync_cues=cues,
            endpoint=vrm_endpoint,
            **({"idle_expression": turn.idle_expression} if turn and turn.idle_expression else {}),
        )
        spoken.append(spoken_text)
        if turn is not None:
            turn.mark_audio()
        logger.info(
            f"[stream] Chunk played: {filename} ({duration_s:.2f}s), "
            f"expression={parsed.expression}, text={spoken_text[:60]!r}"
        )

        if on_chunk_played is not None:
            try:
                on_chunk_played(chunk_text, parsed)
            except Exception as exc:
                logger.warning(f"[stream] on_chunk_played callback failed: {exc}", exc_info=True)

        # Only now (AFTER sending) sleep for as long as the audio takes -
        # so the VRM client does not get the next chunk before the current
        # one has finished playing. See the module docstring: riko_project
        # does exactly the same in its playback worker.
        if turn is None:
            time.sleep(duration_s + _INTER_CHUNK_PAD_S)
        else:
            turn.cancel.wait(duration_s + _INTER_CHUNK_PAD_S)  # returns early on interrupt

    control = {} if turn is None else {"cancel": turn.cancel, "spoken": spoken, "internal": turn.internal}
    full_text = ai_system.chat_streaming(user_input, on_chunk=_play_chunk, **control)

    # Turn-wide note: in case the LLM set no single [ANIMATION:...] tag in
    # the ENTIRE response. NOTE: unlike core.py#queue_worker (non-streaming),
    # no fallback animation is DELIBERATELY forced in afterwards here - a
    # separate, audio-less /talk call (duration=0.0) would fail (422) on the
    # VRM server at TalkRequest.audio_duration (Field(..., gt=0), see
    # vrm_server.py). A new, suitable payload format would be a separate,
    # untested client-side change - deliberately not part of this patch
    # (see README).
    if not any_animation_sent:
        logger.info(
            "[stream] Turn ended without any animation (no [ANIMATION:...] tag "
            "in the entire response) - unlike the non-streaming path, no fallback "
            "animation is forced in afterwards here, see comment."
        )

    return full_text
