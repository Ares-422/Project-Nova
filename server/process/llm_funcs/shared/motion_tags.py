"""
shared/motion_tags.py - [MOTION:<name>] tags (toggle motions).

Syntax stays `[MOTION:eyes.roll]`. The FIRST occurrence of a name in a
response turns the motion on, the SECOND turns it off, the third on again, etc.

Which names are allowed (and what they do) is defined in
character_files/modules/motion_tags.yaml. If the file is missing or empty,
there are no allowed motions: [MOTION:...] tags are then discarded like any
other unknown tag and the prompt does not mention them.
"""

from __future__ import annotations

import logging
import re

logger = logging.getLogger(__name__)

__all__ = [
    "MOTION_RE",
    "MotionConfig",
    "load_motion_config",
    "normalize_motion_name",
    "build_motion_prompt",
]

MOTION_RE = re.compile(r"\[MOTION:([^\]]+)\]", re.IGNORECASE)

_DEFAULT_MAX_TAGS = 4


class MotionConfig:
    """Loaded motion list (name -> comment) plus limits."""

    def __init__(
        self,
        motions: dict[str, str] | None = None,
        max_tags_per_response: int = _DEFAULT_MAX_TAGS,
        max_active_hint: int = 2,
    ) -> None:
        self.motions: dict[str, str] = dict(motions or {})
        self.max_tags_per_response = max(1, int(max_tags_per_response))
        self.max_active_hint = max(1, int(max_active_hint))

    def __bool__(self) -> bool:
        return bool(self.motions)

    def __contains__(self, name: object) -> bool:
        return name in self.motions


def normalize_motion_name(raw: str) -> str:
    """'  Eyes.Roll ' -> 'eyes.roll'. '_' and ' ' are also tolerated as '.'
    ('head turn left' -> 'head.turn.left'), because small models like to do that."""
    name = (raw or "").strip().lower()
    return re.sub(r"[\s]+", ".", name)


def _coerce_config(data: dict) -> MotionConfig:
    raw = data.get("motions") if isinstance(data, dict) else None
    motions: dict[str, str] = {}
    if isinstance(raw, dict):
        for key, comment in raw.items():
            name = normalize_motion_name(str(key))
            if name:
                motions[name] = str(comment or "").strip()
    elif isinstance(raw, list):  # tolerant: names only, without comment
        for key in raw:
            name = normalize_motion_name(str(key))
            if name:
                motions[name] = ""
    try:
        max_tags = int(data.get("max_tags_per_response", _DEFAULT_MAX_TAGS))
    except (TypeError, ValueError):
        max_tags = _DEFAULT_MAX_TAGS
    try:
        max_active = int(data.get("max_active_hint", 2))
    except (TypeError, ValueError):
        max_active = 2
    return MotionConfig(motions, max_tags, max_active)


def load_motion_config() -> MotionConfig:
    """Loads motion_tags.yaml via the ConfigHub (with mtime cache: changes
    take effect without restart). Fail-soft: empty config on errors."""
    try:
        from config_hub.config_hub import HUB

        data = HUB.load_yaml_config("motion_tags.yaml", env_var="MOTION_TAGS_CONFIG_PATH")
        return _coerce_config(data)
    except Exception:
        logger.warning("[motion] Could not load motion_tags.yaml - no motions.", exc_info=True)
        return MotionConfig()


def build_motion_prompt(config: MotionConfig | None = None) -> str:
    """Prompt section for the LLM; empty if no motions are configured."""
    cfg = config if config is not None else load_motion_config()
    if not cfg:
        return "\n* Do not use [MOTION:...] tags."

    lines = [
        "\n\nMOTION tags are optional body-language switches.",
        "\nSyntax: [MOTION:name]  (example: [MOTION:head.tilt.left])",
        "\nEach tag TOGGLES that motion: the FIRST time a name appears in your "
        "response the motion turns ON, the SECOND time it turns OFF "
        "(third time on again, and so on).",
        "\nPlace the tag directly before the words it should accompany. "
        "The motion starts exactly when those words are spoken.",
        "\nAlways close a motion again with a second tag of the same name "
        "after a few words - unless it should last until the end of the "
        "response.",
        f"\nUse at most {cfg.max_active_hint} motions at the same time and at "
        f"most {cfg.max_tags_per_response} MOTION tags per response.",
        "\nUse motions sparingly - only where they genuinely fit the moment.",
        "\nValid MOTION names are ONLY:",
    ]
    for name, comment in cfg.motions.items():
        lines.append(f"\n{name}" + (f" - {comment}" if comment else ""))
    lines.append(
        "\nNever invent other MOTION names. "
        "Example: Oh, really? [MOTION:eyes.roll]Sure, whatever you say.[MOTION:eyes.roll] Anyway."
    )
    return "".join(lines)
