"""
shared/output_tags.py – Shared regex definitions for the new
tag-based LLM output format:

    [EMOTION:<label> <intensity>]        - one-time, applies to the whole TTS output
    [EXPRESSION:<label> <intensity>]     - applies from here until the next EXPRESSION tag
    [ANIMATION:<free text>]              - one-time event, semantically matched
                                           against known animation names
    [VFX:<system>:<id>]                  - one-time visual effect event,
                                           system is scene/particle/avatar,
                                           id exactly from the VFX catalog
    [MOTION:<name>]                      - TOGGLE of a motion block (1st tag on,
                                           2nd off, ...), see motion_tags.py
    [CUSTOM:<name>]                      - one-time custom timeline animation
    [CUSTOM:clip|sequence:<name>]          (clip or sequence from the Animations
                                           tab), see custom_anim_catalog.py

Replaces the previous JSON response format - that led to hallucinations and
broken JSON structures with smaller/faster LLMs. The tag format sits linearly
inline in the prose: a broken single tag swallows at most itself instead of the
whole response, and it can be extracted robustly via regex without JSON parsing.

Lives here (instead of in chat_server/) because both core/history.py
(persistence - only needs "tags gone, plain text") and chat_server/utils.py
(full evaluation incl. text positions and animation matching) must know the
same tag syntax, but chat_server must NOT be imported by process/llm_funcs
(the dependency direction is always chat_server -> process, never the reverse -
see existing imports in chat_server/core.py).

--- Safety net against tag hallucinations -------------------------------
Smaller/faster LLMs (see e.g. log from 2026-09-10: [MCF]/[PAE] in the
output, although only EMOTION/EXPRESSION/ANIMATION are allowed) tend to copy
formatting patterns from the system prompt, even if they only appear there for
internal debug/logging purposes (e.g. "### ... (MCF) ###" headings). So that
something like that NEVER lands unfiltered in speak_text (and thus reaches TTS
or the frontend), in addition to the three known tag patterns there is a
generic catch-all regex (UNKNOWN_BRACKET_RE) that removes EVERY square-bracket
token that does not structurally match EMOTION/EXPRESSION/ANIMATION. Per
_build_output_format the LLM may only output prose + these three tags anyway -
anything else in brackets is by definition invalid.

In addition, EMOTION/EXPRESSION labels are content-checked against the allowed
value lists (ALLOWED_EMOTIONS/ALLOWED_EXPRESSIONS): a structurally correct but
content-wise invalid tag like "[EMOTION:excited 0.9]" matches KNOWN_TAG_RE (so
it must be removed from speak_text), but its label is NOT in ALLOWED_EMOTIONS -
callers (chat_server.utils.parse_llm_output) must then not adopt its payload.
See there.

--- Drama-3 direction cues (go to TTS, not to display/VRM) -------------------
Fish Audio Drama 3 knows two additional control types directly in the text:

    [warm, affectionate and playful]   - freely formulated direction cue in
                                          square brackets, applies from here
                                          until the next cue
    <whisper>...</whisper>             - paired word tags (whisper, emphasis,
                                          soft, fast, slow, stress, forceful),
                                          affect only the enclosed words

Both must go into the TTS text but NOT into speak_text (subtitles, lip-sync,
history, memory). parse_llm_output() therefore returns two texts: speak_text
(clean) and tts_text (with cues). So that the free brackets are not confused
with hallucinated pseudo-tags ([MCF], [note] ...), a direction cue
(see direction_text) must be: multiple words or a comma, no colon, not
entirely UPPERCASE, not on the blocklist; a single word only from a small
whitelist ([sigh], [giggle] ...).
"""

from __future__ import annotations

import re

__all__ = [
    "ALLOWED_EMOTIONS",
    "ALLOWED_EXPRESSIONS",
    "EMOTION_RE",
    "EXPRESSION_RE",
    "ANIMATION_RE",
    "VFX_RE",
    "MOTION_RE",
    "CUSTOM_RE",
    "BEAT_RE",
    "KNOWN_TAG_RE",
    "ANY_TAG_RE",
    "DRAMA_WORD_TAGS",
    "WORD_TAG_RE",
    "MAX_DIRECTIONS_PER_REPLY",
    "balance_word_tags",
    "direction_text",
    "clamp_intensity",
    "limit_sentences",
    "normalize_tags",
    "strip_tags",
]

# The only labels the rest of the pipeline actually understands (TTS emotion
# vector in tts_client.py#_EMOTION_VECTOR_INDEX, VRM expression blendshapes).
# Must stay in sync with core/prompt_builder.py#_build_output_format - that is
# the only place where the LLM is told these values at all.
ALLOWED_EMOTIONS = {
    "happy",
    "angry",
    "sad",
    "afraid",
    "disgusted",
    "melancholic",
    "surprised",
    "calm",
}
ALLOWED_EXPRESSIONS = {
    "neutral",
    "happy",
    "angry",
    "sad",
    "relaxed",
    "surprised",
}

EMOTION_RE = re.compile(r"\[EMOTION:([a-zA-Z_]+)\s+([01](?:\.\d+)?)\]")
EXPRESSION_RE = re.compile(r"\[EXPRESSION:([a-zA-Z_]+)\s+([01](?:\.\d+)?)\]")
ANIMATION_RE = re.compile(r"\[ANIMATION:([^\]]+)\]")
# [VFX:<system>:<id>] - system is scene|particle|avatar (letters/underscore
# only), id the exact catalog key. Whether both system AND id actually
# exist in the catalog is checked by the caller (chat_server.utils.parse_llm_output)
# - here only the syntax.
VFX_RE = re.compile(r"\[VFX:([a-zA-Z_]+):([^\]]+)\]")
# [MOTION:<name>] - toggle of a motion block (eyes.roll, head.tilt.left ...).
# Whether the name is allowed is decided by motion_tags.yaml (see motion_tags.py).
MOTION_RE = re.compile(r"\[MOTION:([^\]]+)\]", re.IGNORECASE)
# [CUSTOM:<name>] or [CUSTOM:clip:<name>] / [CUSTOM:sequence:<name>] - a custom
# timeline animation. The name is free text (clip names contain spaces and
# commas), it is matched against the catalog in chat_server.custom_anim_match.
CUSTOM_RE = re.compile(r"\[CUSTOM:([^\]]+)\]", re.IGNORECASE)
# [BEAT:<word>] - ONE small mood word (BEAT mode, see shared/beat_registry.py and
# chat_server/choreographer.py). The server turns it into pose/clip/motion/vfx.
BEAT_RE = re.compile(r"\[BEAT:([^\]]+)\]", re.IGNORECASE)

# Purely structural matching of the known tag families (does NOT check whether
# the EMOTION/EXPRESSION label is in the allowed value lists or the VFX id is
# in the catalog - that happens separately, see module docstring). A tag with
# invalid content still matches here, because syntactically it is still "our"
# tag format and therefore must be removed from speak_text either way.
KNOWN_TAG_RE = re.compile(
    r"\[EMOTION:[a-zA-Z_]+\s+[01](?:\.\d+)?\]"
    r"|\[EXPRESSION:[a-zA-Z_]+\s+[01](?:\.\d+)?\]"
    r"|\[ANIMATION:[^\]]+\]"
    r"|\[VFX:[a-zA-Z_]+:[^\]]+\]"
    r"|\[(?i:MOTION):[^\]]+\]"
    r"|\[(?i:CUSTOM):[^\]]+\]"
    r"|\[(?i:BEAT):[^\]]+\]"
)

# Catch-all net for EVERYTHING else that looks like a bracket tag -
# hallucinated pseudo-tags like "[MCF]", "[PAE]", "[SYSTEM]", "[note]" etc.
# Per the prompt spec (_build_output_format: "Respond ONLY with prose +
# tags") nothing else in square brackets is allowed in the output anyway.
# Bounded length + no nested "[" / "]" / newline, so that
# the regex does not "eat across" independent text parts.
UNKNOWN_BRACKET_RE = re.compile(r"\[[^\[\]\n]{1,80}\]")

# The seven documented word tags of Fish Audio Drama 3. They are
# PAIRED (<whisper>words</whisper>) and affect only the words in between.
DRAMA_WORD_TAGS = (
    "whisper",
    "emphasis",
    "soft",
    "fast",
    "slow",
    "stress",
    "forceful",
)
WORD_TAG_RE = re.compile(r"</?(?:" + "|".join(DRAMA_WORD_TAGS) + r")>", re.IGNORECASE)
_EMPTY_WORD_PAIR_RE = re.compile(r"<(" + "|".join(DRAMA_WORD_TAGS) + r")>\s*</\1>")

# At most this many free direction cues per response/chunk go to TTS.
# More is rarely useful and makes the voice sound restless; the rest is
# discarded like an unknown tag.
MAX_DIRECTIONS_PER_REPLY = 6

# Individual words that pass as a direction cue (sounds/adverbs).
# Anything else in a single word ([note], [system], [mcf] ...) is by definition
# a hallucinated tag.
_SINGLE_WORD_DIRECTIONS = frozenset(
    {
        "sigh",
        "sighs",
        "sighing",
        "laugh",
        "laughs",
        "laughing",
        "giggle",
        "giggles",
        "giggling",
        "chuckle",
        "chuckles",
        "gasp",
        "gasps",
        "sniff",
        "sniffs",
        "groan",
        "groans",
        "yawn",
        "yawns",
        "cough",
        "coughs",
        "hum",
        "hums",
        "scoff",
        "scoffs",
        "gulp",
        "breath",
        "pause",
        "softly",
        "warmly",
        "gently",
        "quietly",
        "sarcastically",
        "teasingly",
        "playfully",
        "cheerfully",
        "excitedly",
        "nervously",
        "wistfully",
        "firmly",
    }
)
# First word at which a bracket is guaranteed not to be a voice direction.
_DIRECTION_BLOCKLIST = frozenset(
    {
        "system",
        "user",
        "assistant",
        "note",
        "notes",
        "debug",
        "thinking",
        "think",
        "internal",
        "instruction",
        "instructions",
        "tool",
        "error",
        "ooc",
        "narrator",
        "action",
        "scene",
        "mcf",
        "pae",
    }
)


def direction_text(tag_text: str) -> str | None:
    """Return the content of a free direction cue ("[soft giggle]" ->
    "soft giggle") or None if the bracket is not one (pseudo-tag,
    family tag, number ...). See module docstring for the criteria."""
    if not tag_text.startswith("[") or not tag_text.endswith("]"):
        return None
    inner = re.sub(r"\s+", " ", tag_text[1:-1]).strip()
    if not 3 <= len(inner) <= 80:
        return None
    if ":" in inner:  # [FOO:bar], [EMOTION:...], [MOTION:...]
        return None
    if not any(ch.isalpha() for ch in inner) or inner.isupper():
        return None  # "[0.8]", "[MCF]", "[PAE]"
    words = [w for w in re.split(r"[\s,]+", inner.lower()) if w]
    if not words or words[0] in _DIRECTION_BLOCKLIST:
        return None
    # Single word only via whitelist - except non-ASCII text: Drama 3
    # understands directions in any language, and a Chinese/Russian
    # sentence is not a hallucinated pseudo-tag.
    if len(words) == 1 and inner.isascii():
        return inner if words[0] in _SINGLE_WORD_DIRECTIONS else None
    return inner


def balance_word_tags(text: str) -> str:
    """Makes the paired word tags well-formed so that the TTS never reads an
    orphaned tag: names are lowercased, at most one tag stays open at a time
    (a new one closes the old), a closing tag without a counterpart is dropped,
    open tags are closed at the end, empty pairs removed. Never raises."""
    out: list[str] = []
    pos = 0
    open_name: str | None = None
    for m in WORD_TAG_RE.finditer(text):
        out.append(text[pos : m.start()])
        pos = m.end()
        raw = m.group(0)
        closing = raw.startswith("</")
        name = raw.strip("</>").lower()
        if not closing:
            if open_name:
                out.append(f"</{open_name}>")
            out.append(f"<{name}>")
            open_name = name
        elif open_name == name:
            out.append(f"</{name}>")
            open_name = None
        # otherwise: orphaned closing tag -> omit
    out.append(text[pos:])
    if open_name:
        out.append(f"</{open_name}>")
    return _EMPTY_WORD_PAIR_RE.sub("", "".join(out))


# A SINGLE pass pattern that strip_tags() AND parse_llm_output() share:
# at each position KNOWN_TAG_RE is tried first (so a well-formed known tag is
# always correctly classified as such), then the Drama-3 word tags, and only
# if neither matches does the catch-all regex apply (which also catches free
# direction cues - whether one of those may go to TTS is decided by
# direction_text()). That is the ONE place that decides "does this stay in
# speak_text (and thus go to the frontend) or not" - nothing bracket-shaped
# gets past it.
ANY_TAG_RE = re.compile(
    f"(?:{KNOWN_TAG_RE.pattern})|(?i:{WORD_TAG_RE.pattern})|(?:{UNKNOWN_BRACKET_RE.pattern})"
)
_SENTENCE_END_RE = re.compile(r"[.!?…][\"')\]]*(?=\s|$)")

_EMOTION_ALIASES = {
    "caring": "happy",
    "curious": "surprised",
    "excited": "happy",
    "flustered": "surprised",
    "smug": "happy",
}
_EXPRESSION_ALIASES = {
    "caring": "happy",
    "curious": "surprised",
    "excited": "happy",
    "flustered": "surprised",
    "smug": "happy",
}
_FAMILY_TAG_RE = re.compile(
    r"\[(EMOTION|EXPRESSION):([a-zA-Z_]+)(?:\s+([01](?:\.\d+)?))?\]",
    re.IGNORECASE,
)
_SHORT_EMOTION_RE = re.compile(
    r"\[(happy|angry|sad|afraid|disgusted|melancholic|surprised|calm)"
    r"\s*:\s*([01](?:\.\d+)?)\]",
    re.IGNORECASE,
)


def clamp_intensity(value: float) -> float:
    """Force an intensity value into the specified range [0.1, 1.0],
    instead of blindly adopting what the LLM delivered (fail-soft, never raises)."""
    return max(0.1, min(1.0, value))


def limit_sentences(text: str, max_sentences: int) -> str:
    """Keep at most max_sentences complete sentences, preserving output tags."""
    if not text or max_sentences <= 0:
        return text

    sentence_count = 0
    position = 0
    for tag in ANY_TAG_RE.finditer(text):
        for sentence_end in _SENTENCE_END_RE.finditer(text, position, tag.start()):
            sentence_count += 1
            if sentence_count == max_sentences:
                return text[: sentence_end.end()]
        position = tag.end()

    for sentence_end in _SENTENCE_END_RE.finditer(text, position):
        sentence_count += 1
        if sentence_count == max_sentences:
            return text[: sentence_end.end()]

    return text


def normalize_tags(raw: str) -> str:
    """Normalize common local-model tag variants and add safe defaults."""
    text = raw or ""
    # Small local models sometimes copy the Ollama conversation labels into
    # their answer. They are transport markers, not spoken content.
    text = re.sub(
        r"(?i)(?:^|[,;:]\s*)\b(?:user|assistant)\s*:\s*",
        "",
        text,
    )
    found_emotion = False
    expression_count = 0

    def replace_family(match: re.Match[str]) -> str:
        nonlocal found_emotion, expression_count
        family = match.group(1).upper()
        label = match.group(2).lower()
        intensity = float(match.group(3) or 0.6)
        aliases = _EMOTION_ALIASES if family == "EMOTION" else _EXPRESSION_ALIASES
        allowed = ALLOWED_EMOTIONS if family == "EMOTION" else ALLOWED_EXPRESSIONS
        label = aliases.get(label, label)
        label = label if label in allowed else ("calm" if family == "EMOTION" else "neutral")
        if family == "EMOTION":
            found_emotion = True
        else:
            expression_count += 1
        return f"[{family}:{label} {clamp_intensity(intensity):.2f}]"

    text = _FAMILY_TAG_RE.sub(replace_family, text)

    def replace_short(match: re.Match[str]) -> str:
        nonlocal found_emotion
        found_emotion = True
        return f"[EMOTION:{match.group(1).lower()} {clamp_intensity(float(match.group(2))):.2f}]"

    text = _SHORT_EMOTION_RE.sub(replace_short, text)
    text = re.sub(r"(?<=\])\s*[,;:]\s*(?=\[)", "", text)
    prefix = ""
    if not found_emotion:
        prefix += "[EMOTION:calm 0.60]"
    if expression_count == 0:
        if found_emotion:
            text = re.sub(
                r"^(\s*\[EMOTION:[^\]]+\])",
                r"\1[EXPRESSION:neutral 0.60]",
                text,
                count=1,
            )
        else:
            prefix += "[EXPRESSION:neutral 0.60]"

    normalized = prefix + text
    if expression_count == 1:
        expression_match = next(
            (
                match
                for match in _FAMILY_TAG_RE.finditer(normalized)
                if match.group(1).upper() == "EXPRESSION"
            ),
            None,
        )
        if expression_match:
            current = expression_match.group(2).lower()
            next_expression = "neutral" if current != "neutral" else "happy"
            second_tag = f"[EXPRESSION:{next_expression} 0.40]"
            # Prefer a new sentence as the visual beat. If the model produced
            # only one sentence, use a word boundary in the latter half so the
            # fallback still creates a real mid-response expression change.
            first_sentence = re.search(r"[.!?](?=\s|$)", normalized[expression_match.end() :])
            sentence_tail = (
                normalized[expression_match.end() + first_sentence.end() :] if first_sentence else ""
            )
            if first_sentence and sentence_tail.strip():
                insert_at = expression_match.end() + first_sentence.end()
                normalized = normalized[:insert_at] + second_tag + normalized[insert_at:]
            else:
                body_start = expression_match.end()
                body = normalized[body_start:]
                boundaries = list(re.finditer(r"\s+", body))
                if boundaries:
                    boundary = boundaries[len(boundaries) // 2]
                    insert_at = body_start + boundary.start()
                    normalized = normalized[:insert_at] + " " + second_tag + normalized[insert_at:]
                else:
                    normalized += second_tag

    return normalized


def strip_tags(raw: str) -> str:
    """Removes ALL bracket-shaped tokens: the three known tag types
    AND everything else that looks like a tag (hallucinated pseudo-tags
    like [MCF], [PAE], ...).

    Intended only for persistence/display (history, long-term memory) - WITHOUT
    position tracking or label validation. For full evaluation
    incl. EMOTION/EXPRESSION label validation see
    chat_server.utils.parse_llm_output.
    """
    cleaned = ANY_TAG_RE.sub("", raw or "")
    # Removed tags often leave double spaces/blank lines behind (e.g.
    # where "[EXPRESSION:happy 0.8]\nHello" was before -> "\nHello" after).
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return re.sub(r"[ \t]{2,}", " ", cleaned).strip()
