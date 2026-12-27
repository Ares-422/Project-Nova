"""chat_server.utils – Helper functions (parsing, cleanup)."""

import logging
import re
import time
from collections.abc import Sequence
from typing import Any

from chat_server.animation_match import match_animation
from chat_server.config import AUDIO_PUBLIC_DIR
from chat_server.custom_anim_match import match_custom, split_custom_query
from chat_server.models import LLMParsedOutput, ScriptEvent
from chat_server.vfx_match import VFX_SYSTEMS, match_vfx
from process.llm_funcs.shared.custom_anim_catalog import MAX_CUSTOM_TAGS_PER_REPLY
from process.llm_funcs.shared.motion_tags import MotionConfig, normalize_motion_name
from process.llm_funcs.shared.output_tags import (
    ALLOWED_EMOTIONS,
    ALLOWED_EXPRESSIONS,
    ANIMATION_RE,
    ANY_TAG_RE,
    BEAT_RE,
    CUSTOM_RE,
    EMOTION_RE,
    EXPRESSION_RE,
    MAX_DIRECTIONS_PER_REPLY,
    MOTION_RE,
    VFX_RE,
    WORD_TAG_RE,
    balance_word_tags,
    clamp_intensity,
    direction_text,
)
from process.llm_funcs.shared.vfx_catalog import pick_fallback_vfx

logger = logging.getLogger(__name__)


def _tidy_text(text: str) -> str:
    """Whitespace smoothing for removed tags: at most one blank line,
    multiple spaces/tabs to a single space (without trimming)."""
    text = re.sub(r"\n{3,}", "\n\n", text)
    return re.sub(r"[ \t]{2,}", " ", text)


def _prefix_len(parts: list[str]) -> int:
    """Length of the spoken text so far AFTER the whitespace smoothing that
    speak_text also undergoes. Only this way does an event's percentage
    position match the finished speak_text - otherwise every removed tag
    next to a space would shift the position by one character."""
    return len(_tidy_text("".join(parts)).lstrip())


def parse_llm_output(
    llm_output: str,
    known_animations: Sequence[str | dict] | None = None,
    embedder: Any = None,
    vfx_catalog: dict | None = None,
    motion_config: MotionConfig | None = None,
    motion_state: dict | None = None,
    custom_catalog: dict | None = None,
    beat_config: Any = None,
) -> LLMParsedOutput:
    """Parse the tag-based LLM response format (see core/prompt_builder.py
    _build_output_format):

        [EMOTION:<label> <intensity>]       - one-time, TTS-wide emotion
        [EXPRESSION:<label> <intensity>]    - holds until the next EXPRESSION tag
        [ANIMATION:<free text>]             - one-time event, semantically matched
        [VFX:<system>:<id>]                 - one-time visual effect event
        [MOTION:<name>]                     - TOGGLE of a motion block (1st on, 2nd off, ...)
        [CUSTOM:<type>:<name>]              - one-time custom clip / sequence (type optional)
        [warm and playful]                  - Drama-3 stage direction (TTS only)
        <whisper>...</whisper> etc.         - Drama-3 word tags (TTS only)

    Fully replaces the earlier JSON format (no more JSON fallback - see the
    design decision: JSON with 7 nested fields led to hallucinations with
    weaker/faster LLMs).

    Args:
        llm_output: Raw text output of the LLM, including tags.
        known_animations: Known animation names (e.g. AISystem._animation_names),
            for the semantic matching of [ANIMATION:...] tags.
        embedder: Optional sentence transformer for match_animation()
            (see chat_server/animation_match.py), None = lexical fallback only.
        vfx_catalog: VFX catalog {system: [{id,label,description}, ...]}
            (e.g. AISystem.get_vfx_catalog()), against which [VFX:<system>:<id>]
            tags are validated and matched. None/empty = VFX tags are dropped.
        motion_config: Allowed [MOTION:...] names (motion_tags.load_motion_config()).
            None/empty = MOTION tags are dropped.
        motion_state: Mutable {name: bool} of the motions that are currently on. Pass the
            SAME dict for every chunk of one streamed response so that a toggle in
            chunk 2 switches off what chunk 1 switched on. None = fresh state per call.
        custom_catalog: Custom animation catalog {"clip": [...], "sequence": [...]}
            (custom_anim_catalog.load_custom_animation_catalog()) against which
            [CUSTOM:...] tags are matched. None/empty = CUSTOM tags are dropped.

    Filtering (see shared/output_tags.py for details):
        - EVERY bracket token that does not structurally fit EMOTION/EXPRESSION/
          ANIMATION (e.g. hallucinated pseudo-tags like [MCF], [PAE]) is removed
          from speak_text and NOT processed further - so it reaches neither TTS
          nor frontend.
        - EMOTION/EXPRESSION labels are additionally checked against
          ALLOWED_EMOTIONS/ALLOWED_EXPRESSIONS. A structurally correct but
          content-wise disallowed tag (e.g. "[EMOTION:excited 0.9]") is also
          removed from the text, but its value is discarded instead of being
          passed on to TTS/VRM (there an unknown label would otherwise lead to
          a silent fallback or error on the receiving side).

        - Drama-3 stage directions (free brackets that direction_text()
          accepts) and paired word tags also disappear from speak_text, but
          remain in tts_text - at the same position in the sentence. Script
          event positions always refer to speak_text, so they are not shifted
          by the cues.

    Returns:
        LLMParsedOutput with a tag- AND garbage-free speak_text, the associated
        tts_text (with cues), initial expression, global TTS emotion and a script
        timeline (percentage position in speak_text) for EXPRESSION/ANIMATION
        events.
    """
    raw = llm_output or ""

    # One pass: collect tags AND count the character position in the
    # resulting (tag-free) spoken text - exactly the position that
    # generate_and_play() later uses as a percentage of the audio length
    # ("text is 100 chars long, tag appears from char 65 -> 65%").
    clean_parts: list[str] = []
    tts_parts: list[str] = []
    directions_kept = 0
    events_raw: list[tuple[int, str, re.Match[str]]] = []
    pos = 0
    for m in ANY_TAG_RE.finditer(raw):
        segment = raw[pos : m.start()]
        clean_parts.append(segment)
        tts_parts.append(segment)
        tag_text = m.group(0)
        # ANY_TAG_RE now matches two kinds of hits: our three known tag types
        # (structurally, via KNOWN_TAG_RE) AND, as a catch-all, ANY other
        # bracket token (UNKNOWN_BRACKET_RE, e.g. hallucinated pseudo-tags like
        # [MCF]/[PAE]). Classification therefore happens explicitly per
        # individual pattern instead of guessing by startswith() prefix - a
        # generic catch-all match like "[MCF]" incidentally does NOT start with
        # "[EMOTION:" or "[EXPRESSION:", so it would earlier have been treated
        # unnoticed in the else branch as "animation" (ANIMATION_RE.match()
        # would have returned None there -> AttributeError on the later
        # m.group(1)).
        emotion_match = EMOTION_RE.match(tag_text)
        expression_match = EXPRESSION_RE.match(tag_text)
        animation_match = ANIMATION_RE.match(tag_text)
        vfx_match = VFX_RE.match(tag_text)
        motion_match = MOTION_RE.match(tag_text)
        custom_match = CUSTOM_RE.match(tag_text)
        beat_match = BEAT_RE.match(tag_text)
        if emotion_match:
            kind = "emotion"
            sub_match = emotion_match
        elif expression_match:
            kind = "expression"
            sub_match = expression_match
        elif animation_match:
            kind = "animation"
            sub_match = animation_match
        elif vfx_match:
            kind = "vfx"
            sub_match = vfx_match
        elif motion_match:
            kind = "motion"
            sub_match = motion_match
        elif custom_match:
            kind = "custom"
            sub_match = custom_match
        elif beat_match:
            kind = "beat"
            sub_match = beat_match
        elif WORD_TAG_RE.fullmatch(tag_text):
            # <whisper>/<soft>/... - TTS only (balanced after the loop).
            kind = "word_tag"
            sub_match = None
            tts_parts.append(tag_text)
        else:
            cue = direction_text(tag_text)
            if cue is not None and directions_kept < MAX_DIRECTIONS_PER_REPLY:
                # Free Drama-3 stage direction: not in speak_text, but at the
                # same position in the TTS text.
                kind = "direction"
                sub_match = None
                directions_kept += 1
                tts_parts.append(f" [{cue}] ")
            else:
                # Neither a known tag nor a usable stage direction - a
                # presumably hallucinated tag (e.g. [MCF], [PAE], [note]) or
                # a direction over the limit. Already removed from speak_text
                # above; here we only log and ignore it.
                kind = "unknown"
                sub_match = None
                logger.warning(
                    "[tags] Filtered out invalid tag-like token (not "
                    "EMOTION/EXPRESSION/ANIMATION/stage direction); reaches "
                    "neither TTS nor frontend: %r",
                    tag_text,
                )
        events_raw.append((_prefix_len(clean_parts), kind, sub_match))
        pos = m.end()
    any_tag_matched = bool(events_raw)
    clean_parts.append(raw[pos:])
    tts_parts.append(raw[pos:])

    def _tidy(parts: list[str]) -> str:
        # Removed tag lines often leave several consecutive blank lines
        # (e.g. between two tag blocks) - smooth to at most one blank line for
        # persistence/TTS, then collapse multiple spaces/tabs as before.
        return _tidy_text("".join(parts)).strip()

    speak_text = _tidy(clean_parts)
    tts_text = _tidy([balance_word_tags("".join(tts_parts))]) if speak_text else ""

    if not speak_text and not any_tag_matched:
        # Fail-soft ONLY for the case "no tags detected, the LLM completely
        # ignored the format" - then raw is already tag-free anyway (no match
        # means raw == joined), so nothing filtered gets pulled back in.
        #
        # IMPORTANT: If, in contrast, tags/invalid tokens were matched and
        # NOTHING remains AFTER filtering (e.g. the reply consisted only of
        # "[MCF]" with no prose at all), we must NOT fall back to raw here -
        # that would pass exactly the just-filtered, invalid tokens through to
        # TTS/frontend unfiltered. In this case speak_text deliberately stays
        # empty; the caller (chat_server/core.py) must treat an empty reply
        # fail-soft (e.g. regenerate or a default filler).
        speak_text = raw.strip()
        tts_text = speak_text
    elif not speak_text and any_tag_matched:
        logger.warning(
            "[tags] LLM reply consisted solely of (invalid) tags, no prose "
            "left - speak_text stays empty instead of passing filtered "
            "tokens through unfiltered."
        )

    total_len = max(len(speak_text), 1)
    emotion: str | None = None
    emotion_intensity: float | None = None
    expression = "neutral"
    first_expression_seen = False
    script: list[ScriptEvent] = []
    motion_on: dict = motion_state if motion_state is not None else {}
    motion_count = 0
    custom_count = 0

    for clean_offset, kind, m in events_raw:
        percent = min(100.0, max(0.0, (clean_offset / total_len) * 100.0))

        if kind == "unknown":
            # Already removed from speak_text and logged above - there is no
            # valid payload here, so nothing more to do.
            continue

        if kind == "emotion":
            label = m.group(1).lower()
            if label not in ALLOWED_EMOTIONS:
                logger.warning(
                    "[tags] Invalid EMOTION label '%s' ignored (allowed: %s) - NOT passed on to TTS.",
                    label,
                    ", ".join(sorted(ALLOWED_EMOTIONS)),
                )
                continue
            if emotion is None:  # only the FIRST counts - no TTS chunks possible
                emotion = label
                emotion_intensity = clamp_intensity(float(m.group(2)))

        elif kind == "expression":
            label = m.group(1).lower()
            if label not in ALLOWED_EXPRESSIONS:
                logger.warning(
                    "[tags] Invalid EXPRESSION label '%s' ignored (allowed: %s) "
                    "- NOT passed on to VRM/frontend.",
                    label,
                    ", ".join(sorted(ALLOWED_EXPRESSIONS)),
                )
                continue
            intensity = clamp_intensity(float(m.group(2)))
            script.append(ScriptEvent(kind="expression", name=label, percent=percent, intensity=intensity))
            if not first_expression_seen:
                expression = label  # starting expression = very first EXPRESSION tag
                first_expression_seen = True

        elif kind == "animation":
            query = m.group(1).strip()
            matched = match_animation(query, known_animations or [], embedder)
            if matched:
                script.append(ScriptEvent(kind="animation", name=matched, percent=percent, raw=query))
            else:
                logger.warning(f"[tags] No matching animation found for '{query}' - tag skipped.")

        elif kind == "vfx":
            system = m.group(1).strip().lower()
            vfx_id = m.group(2).strip()
            if system not in VFX_SYSTEMS or not vfx_catalog:
                logger.warning(
                    "[tags] [VFX:%s:%s] dropped - unknown system or no VFX catalog loaded.",
                    system,
                    vfx_id,
                )
                continue
            # match_vfx covers exact id/label hits and then (if an embedder is
            # available) semantic matching - the LLM is supposed to name the
            # exact id, but a minor typo/alias should still land on the right
            # effect.
            resolved = match_vfx(vfx_id, system, vfx_catalog, embedder)
            if resolved:
                script.append(
                    ScriptEvent(
                        kind="vfx",
                        name=resolved,
                        percent=percent,
                        raw=vfx_id,
                        system=system,
                    )
                )
            else:
                logger.warning(
                    "[tags] No matching VFX effect found for '%s' in system '%s' - tag skipped.",
                    vfx_id,
                    system,
                )

        elif kind == "motion":
            name = normalize_motion_name(m.group(1))
            if not motion_config or name not in motion_config:
                logger.warning("[tags] [MOTION:%s] dropped - motion not allowed (motion_tags.yaml).", name)
                continue
            if motion_count >= motion_config.max_tags_per_response:
                logger.warning(
                    "[tags] [MOTION:%s] dropped - limit of %d MOTION tags per response reached.",
                    name,
                    motion_config.max_tags_per_response,
                )
                continue
            motion_count += 1
            # Toggle: the first tag of a name switches it on, the second off, ...
            enabled = not motion_on.get(name, False)
            motion_on[name] = enabled
            script.append(ScriptEvent(kind="motion", name=name, percent=percent, enabled=enabled))

        elif kind == "beat":
            # BEAT mode: validated against the vocabulary; the Choreographer expands it later.
            word = beat_config.normalize(m.group(1)) if beat_config is not None else None
            if not word:
                logger.warning(
                    "[beats] [BEAT:%s] dropped - %s.",
                    m.group(1).strip(),
                    "beat mode off" if beat_config is None else "not in beats.yaml",
                )
                continue
            script.append(ScriptEvent(kind="beat", name=word, percent=percent, raw=m.group(1).strip()))

        elif kind == "custom":
            requested_kind, query = split_custom_query(m.group(1))
            if custom_count >= MAX_CUSTOM_TAGS_PER_REPLY:
                logger.warning(
                    "[tags] [CUSTOM:%s] dropped - limit of %d CUSTOM tags per response reached.",
                    query,
                    MAX_CUSTOM_TAGS_PER_REPLY,
                )
                continue
            resolved = match_custom(query, custom_catalog, requested_kind, embedder)
            if resolved is None:
                logger.warning("[tags] No matching custom animation found for '%s' - tag skipped.", query)
                continue
            custom_count += 1
            found_kind, found_name = resolved
            script.append(
                ScriptEvent(
                    kind="custom",
                    name=found_name,
                    percent=percent,
                    raw=query,
                    custom_kind=found_kind,
                )
            )

    # Server fallback: the small model often omits the [VFX:...] tag (it is
    # a token it was never trained on). So that EVERY reply still shows an
    # effect, here - ONLY when no valid VFX event was parsed - an effect
    # matching the emotion is inserted. A tag set by the LLM always takes
    # precedence.
    if vfx_catalog and not any(event.kind == "vfx" for event in script):
        fallback = pick_fallback_vfx(emotion, vfx_catalog, context=speak_text)
        if fallback:
            fb_system, fb_id = fallback
            script.append(
                ScriptEvent(
                    kind="vfx",
                    name=fb_id,
                    percent=0.0,
                    raw="fallback",
                    system=fb_system,
                )
            )
            logger.info(
                "[vfx] LLM provided no [VFX:...] tag - inserted fallback effect %s:%s (emotion=%s).",
                fb_system,
                fb_id,
                emotion,
            )

    return LLMParsedOutput(
        speak_text=speak_text,
        tts_text=tts_text,
        expression=expression,
        emotion=emotion,
        emotion_intensity=emotion_intensity,
        script=script,
    )


def choose_fallback_animation(expression: str, available: Sequence[str | dict]) -> str | None:
    """Choose a fallback animation based on the expression."""
    if not available:
        return None

    names = [
        (item if isinstance(item, str) else item.get("name", ""))
        for item in available
        if isinstance(item, (str, dict))
    ]
    names = [n for n in names if n]
    if not names:
        return None

    expr = (expression or "").lower().strip()
    if expr:
        for name in names:
            if expr in name.lower():
                return name
    return names[0]


def cleanup_audio() -> int:
    """Delete temporary audio files from the public audio directory.

    Returns:
        Number of deleted files.
    """
    deleted_count = 0
    if AUDIO_PUBLIC_DIR.exists():
        for file_path in AUDIO_PUBLIC_DIR.glob("*.wav"):
            try:
                file_path.unlink()
                deleted_count += 1
            except OSError as e:
                logger.warning(f"[audio] Could not delete file {file_path}: {e}")
    logger.info(f"[audio] Cleaned up {deleted_count} files")
    return deleted_count


def prune_audio(max_files: int = 50, max_age_seconds: float = 3600.0) -> int:
    """Clean up old TTS outputs automatically without disturbing ongoing playback.

    Deleted are ``*.wav`` files older than ``max_age_seconds`` OR beyond the
    ``max_files`` newest ones. The newest files are always kept, since the
    VRM server may be serving them right now.

    Returns:
        Number of deleted files.
    """
    if not AUDIO_PUBLIC_DIR.exists():
        return 0
    try:
        files = sorted(AUDIO_PUBLIC_DIR.glob("*.wav"), key=lambda f: f.stat().st_mtime, reverse=True)
    except OSError as exc:
        logger.warning(f"[audio] Prune: directory not readable: {exc}")
        return 0

    now = time.time()
    deleted = 0
    for idx, file_path in enumerate(files):
        try:
            too_many = idx >= max_files
            too_old = now - file_path.stat().st_mtime > max_age_seconds
            if too_many or too_old:
                file_path.unlink()
                deleted += 1
        except OSError as exc:
            logger.warning(f"[audio] Prune: could not delete {file_path}: {exc}")
    if deleted:
        logger.info(f"[audio] Prune: removed {deleted} old file(s)")
    return deleted
