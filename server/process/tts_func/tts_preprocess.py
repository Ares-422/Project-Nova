"""
tts_preprocess.py  –  Text preprocessing for LLM outputs before TTS generation.

Cleans text of artifacts that are disruptive for speech models,
and normalizes punctuation and whitespace.
"""

import logging
import re

from process.llm_funcs.shared.output_tags import WORD_TAG_RE, balance_word_tags

logger = logging.getLogger(__name__)

__all__ = ["clean_llm_output", "clean_tts_input", "prepare_tts_texts"]

# Explicit constants instead of magic strings/regex
# Allowed punctuation: standard punctuation + German/European characters
_ALLOWED_PUNCTUATION = ".,!?'\":;…–—"
_REGEX_PARENTHESIS = re.compile(r"\([^)]*\)")
_REGEX_NON_ALLOWED_CHARS = re.compile(rf"[^\w\s{re.escape(_ALLOWED_PUNCTUATION)}]")
_REGEX_MULTIPLE_SPACES = re.compile(r"\s+")

# Drama-3 control that must be preserved in the TTS text: a free direction
# cue in square brackets OR one of the paired word tags.
_REGEX_CUE_OR_WORD_TAG = re.compile(r"\[[^\[\]\n]{1,80}\]|" + WORD_TAG_RE.pattern, re.IGNORECASE)
# Within a direction cue only words and simple punctuation are
# allowed (hyphens stay, unlike in the spoken text).
_REGEX_CUE_NOT_ALLOWED = re.compile(r"[^\w\s,'\-.!?…]")


def _clean_spoken(text: str) -> str:
    """Steps 1-4 of the cleanup for SPOKEN text - without trimming and
    without whitespace collapse, so that edges next to cues/word tags are preserved."""
    cleaned = text.replace("-", " ")
    cleaned = _REGEX_PARENTHESIS.sub("", cleaned)
    cleaned = cleaned.replace("\u2019", "'")
    return _REGEX_NON_ALLOWED_CHARS.sub("", cleaned)


def clean_llm_output(text: str, is_lowercase: bool = False) -> str:
    """Cleans LLM output for forwarding to TTS systems.

    Removes bracket contents, normalizes apostrophes, removes disruptive
    special characters and normalizes whitespace. This is the CLEAN variant
    (display/lip-sync); for the TTS call with direction cues see
    clean_tts_input().

    Args:
        text: The raw text from the LLM.
        is_lowercase: Whether the text should be converted to lowercase.
                      Default: False (the TTS needs natural capitalization
                      for prosody).

    Returns:
        The cleaned and normalized text, or ``""`` if the input is
        empty or not a string (see log warning in that case).
    """
    if not isinstance(text, str) or not text.strip():
        logger.warning("[tts_prep] Received empty or invalid text for preprocessing.")
        return ""

    # 1.-4. Handle hyphens, bracket contents (e.g. *laughs* / (laughs)), apostrophes
    #       and non-allowed characters
    cleaned_text = _clean_spoken(text)

    # 5. Collapse multiple spaces into a single one and trim
    cleaned_text = _REGEX_MULTIPLE_SPACES.sub(" ", cleaned_text).strip()

    # 6. Lowercasing (TTS models often perform better with it)
    if is_lowercase:
        cleaned_text = cleaned_text.lower()

    logger.debug("[tts_prep] Text cleaned. Original length: %d, New length: %d", len(text), len(cleaned_text))
    return cleaned_text


def clean_tts_input(text: str) -> str:
    """Like clean_llm_output(), but Drama-3 control is preserved.

    Free direction cues (``[warm and playful]``) and paired word tags
    (``<whisper>...</whisper>``) are passed through unchanged (the
    cue only stripped of special characters, the tags balanced); the text
    in between is cleaned exactly as in clean_llm_output().

    Returns:
        The TTS input text or ``""`` if nothing speakable remains
        (e.g. only direction cues) - then no audio may be generated.
    """
    if not isinstance(text, str) or not text.strip():
        logger.warning("[tts_prep] Received empty or invalid text for preprocessing.")
        return ""

    pieces: list[str] = []
    pos = 0
    for match in _REGEX_CUE_OR_WORD_TAG.finditer(text):
        pieces.append(_clean_spoken(text[pos : match.start()]))
        token = match.group(0)
        if token.startswith("["):
            cue = _REGEX_CUE_NOT_ALLOWED.sub("", token[1:-1])
            cue = _REGEX_MULTIPLE_SPACES.sub(" ", cue).strip()
            pieces.append(f" [{cue}] " if cue else " ")
        else:
            pieces.append(token.lower())
        pos = match.end()
    pieces.append(_clean_spoken(text[pos:]))

    result = balance_word_tags("".join(pieces))
    result = _REGEX_MULTIPLE_SPACES.sub(" ", result).strip()

    if not re.search(r"\w", _REGEX_CUE_OR_WORD_TAG.sub("", result)):
        return ""
    return result


def prepare_tts_texts(speak_text: str, tts_text: str = "") -> tuple[str, str]:
    """Returns ``(spoken, tts_input)`` for ONE utterance.

    ``spoken`` is the clean text for subtitles/lip-sync (VRM server),
    ``tts_input`` the text for the TTS server including direction cues.
    Both are empty if there is nothing to speak. Fail-soft: if
    cleaning fails, the raw text is used.
    """
    try:
        spoken = clean_llm_output(speak_text)
    except Exception as exc:
        logger.warning("[tts_prep] clean_llm_output failed, using raw text: %s", exc, exc_info=True)
        spoken = speak_text or ""
    if not spoken.strip():
        return "", ""

    try:
        tts_input = clean_tts_input(tts_text or speak_text)
    except Exception as exc:
        logger.warning("[tts_prep] clean_tts_input failed, using clean text: %s", exc, exc_info=True)
        tts_input = spoken
    return spoken, tts_input or spoken
