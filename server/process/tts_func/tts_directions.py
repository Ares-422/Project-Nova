"""
tts_directions.py - Translates Nova's [EMOTION:<label> <intensity>] into a
Drama-3 direction cue.

Fish Audio Drama 3 has no fixed emotion list; instead it understands freely
formulated directions in square brackets that apply from their position up to
the next direction (e.g. ``[warm, affectionate and playful] Hi!``).
The LLM's EMOTION tag (8 fixed labels + intensity 0.1-1.0) is translated here
into such a direction and prepended to the text.

The LLM's own directions take precedence: if the text already starts with
``[...]``, nothing is prepended - two competing directions at the start of
the sentence would only contradict each other.
"""

from __future__ import annotations

__all__ = ["EMOTION_DIRECTIONS", "emotion_direction", "apply_emotion_direction"]

DEFAULT_INTENSITY = 0.6
_LOW_BELOW = 0.4  # < 0.4        -> "low"
_HIGH_FROM = 0.75  # >= 0.75      -> "high", in between "mid"

# label -> (low, mid, high); None = no direction (neutral voice).
EMOTION_DIRECTIONS: dict[str, tuple[str | None, str, str]] = {
    "happy": ("lightly cheerful", "warm and cheerful", "bright, joyful and delighted"),
    "angry": ("irritated, clipped", "angry and sharp", "furious, forceful and biting"),
    "sad": ("quietly sad", "sad and subdued", "deeply sad, voice trembling"),
    "afraid": ("nervous, hesitant", "anxious and uneasy", "frightened, breathless"),
    "disgusted": ("mildly distasteful", "disgusted", "repulsed, curling the lip"),
    "melancholic": ("wistful", "melancholic and reflective", "heavy, longing melancholy"),
    "surprised": ("mildly surprised", "surprised and curious", "astonished, wide-eyed"),
    # calm is the models' default value (often 0.9) - even at high intensity
    # only "relaxed", otherwise every normal reply sounds tired/whispering.
    "calm": (None, "calm and relaxed", "calm and relaxed"),
}


def emotion_direction(emotion: str | None, intensity: float | None = None) -> str | None:
    """Direction cue (without brackets) for emotion+intensity or None."""
    if not emotion:
        return None
    bands = EMOTION_DIRECTIONS.get(emotion.strip().lower())
    if bands is None:
        return None
    value = DEFAULT_INTENSITY if intensity is None else intensity
    if value < _LOW_BELOW:
        return bands[0]
    return bands[1] if value < _HIGH_FROM else bands[2]


def apply_emotion_direction(text: str, emotion: str | None, intensity: float | None = None) -> str:
    """Prepends the emotion direction cue to the TTS text (see module
    docstring). Returns the text unchanged if no direction applies
    or it already starts with its own direction."""
    if text.lstrip().startswith("["):
        return text
    cue = emotion_direction(emotion, intensity)
    return f"[{cue}] {text}" if cue else text
