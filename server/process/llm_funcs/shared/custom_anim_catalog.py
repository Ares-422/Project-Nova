"""
shared/custom_anim_catalog.py - catalog of custom timeline animations for prompt + matching.

Custom animations are the clips and sequences that are built in the web client
(Animations tab -> "Custom animations") and stored as one JSON file per item:

    clips/<id>.json       keyframed bones / emotions / eyelids / motion blocks / VFX
    sequences/<id>.json   clips played one after another: {"name", "loop", "steps": [{"clip", "transition"}]}

The LLM can trigger them like VFX effects:

    [CUSTOM:sequence:Look, shock, shy]      or      [CUSTOM:clip:Curious look-around]

This module loads the available items (fail-soft) and builds the prompt section.
It lives here, next to vfx_catalog.py, because BOTH the system prompt
(core/prompt_builder.py) and the tag matching (chat_server) need the catalog and the
prompt builder must never import from chat_server.

Where the files are read from (same priority as the client's TimelineStore - a file
of the animation server wins over a bundled client file with the same name):

    1. server_animation/{clips,sequences}/*.json                (written by the editor)
    2. client/src/animations_custom/{clips,sequences}/*.json    (bundled with the client)

The catalog is addressed by the DISPLAY NAME (the "name" field inside the JSON, not the
file name) - exactly what the client uses to look an item up.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

__all__ = [
    "CUSTOM_KINDS",
    "MAX_CUSTOM_TAGS_PER_REPLY",
    "load_custom_animation_catalog",
    "build_custom_animation_prompt",
    "empty_custom_catalog",
]

CUSTOM_KINDS = ("clip", "sequence")

# Hard upper limit of [CUSTOM:...] tags per reply (excess tags are dropped by the parser).
MAX_CUSTOM_TAGS_PER_REPLY = 2

_FILE_MAX_BYTES = 2_000_000  # same limit as server_animation/server.py
_NAME_MAX = 60  # client: normalizeClip / normalizeSequence
_DESCRIPTION_MAX = 160

# kind -> (folder under server_animation, folder under client/src/animations_custom)
_FOLDERS = {"clip": "clips", "sequence": "sequences"}


def empty_custom_catalog() -> dict[str, list[dict[str, Any]]]:
    return {kind: [] for kind in CUSTOM_KINDS}


def _display_name(raw: Any, default: str) -> str:
    """Mirror of the client's name normalisation (AnimationTimeline.js)."""
    name = str(raw if raw is not None else default).strip()[:_NAME_MAX].strip()
    return name or default


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        if path.stat().st_size > _FILE_MAX_BYTES:
            raise ValueError("file too large")
        with path.open(encoding="utf-8") as file:
            data = json.load(file)
        if not isinstance(data, dict):
            raise ValueError("top level must be a JSON object")
        return data
    except (OSError, ValueError) as exc:  # JSONDecodeError is a ValueError
        logger.warning("[custom] Could not read %s: %s", path, exc)
        return None


def _read_folder(folder: Path) -> list[tuple[str, dict[str, Any]]]:
    if not folder.is_dir():
        return []
    items = []
    for path in sorted(folder.glob("*.json"), key=lambda p: p.name.lower()):
        if path.name.startswith("."):
            continue  # temp files of the atomic save
        data = _read_json(path)
        if data is not None:
            items.append((path.stem, data))
    return items


def _description(data: dict[str, Any]) -> str:
    text = data.get("description")
    return " ".join(str(text).split())[:_DESCRIPTION_MAX] if isinstance(text, str) else ""


def _auto_clip_description(data: dict[str, Any]) -> str:
    """Short hint derived from the clip content, used when the JSON has no description."""
    parts: list[str] = []
    channels = data.get("channels") if isinstance(data.get("channels"), dict) else {}
    bones: list[str] = []
    emotions: list[str] = []
    eyes = False
    for channel in channels:
        kind, _, rest = str(channel).partition(".")
        if kind == "bone":
            bone = rest.rsplit(".", 1)[0]
            if bone and bone not in bones:
                bones.append(bone)
        elif kind == "emotion" and rest and rest not in emotions:
            emotions.append(rest)
        elif kind in ("eyelid", "pupil"):
            eyes = True
    if bones:
        parts.append("moves " + ", ".join(bones[:4]))
    if emotions:
        parts.append("emotion " + ", ".join(emotions[:3]))
    if eyes:
        parts.append("eyes")
    blocks = data.get("blocks")
    if isinstance(blocks, list) and blocks:
        parts.append("motion blocks")
    return "; ".join(parts)


def load_custom_animation_catalog(project_root: Path) -> dict[str, list[dict[str, Any]]]:
    """Loads all custom clips and sequences. Never raises.

    Returns {"clip": [...], "sequence": [...]}; every entry has ``name`` and
    ``description``, clips additionally ``duration`` and ``loop``, sequences ``loop``
    and ``steps`` (names of the clips that exist). Sequences without any existing
    clip are skipped - the client could not play them either.
    """
    root = Path(project_root)
    sources = (
        root / "server_animation",
        root / "client" / "src" / "animations_custom",
    )

    catalog = empty_custom_catalog()
    try:
        clips: dict[str, dict[str, Any]] = {}
        sequences: dict[str, dict[str, Any]] = {}

        # Lowest priority first, so a later source overwrites an earlier one.
        for source in reversed(sources):
            for file_id, data in _read_folder(source / _FOLDERS["clip"]):
                name = _display_name(data.get("name"), "Untitled")
                try:
                    duration = round(min(600.0, max(0.1, float(data.get("duration", 3)))), 2)
                except (TypeError, ValueError):
                    duration = 3.0
                clips[name] = {
                    "name": name,
                    "id": file_id,
                    "description": _description(data) or _auto_clip_description(data),
                    "duration": duration,
                    "loop": bool(data.get("loop")),
                }
            for file_id, data in _read_folder(source / _FOLDERS["sequence"]):
                name = _display_name(data.get("name"), "Sequence")
                raw_steps = data.get("steps") if isinstance(data.get("steps"), list) else []
                steps = [
                    str(step["clip"])[:80]
                    for step in raw_steps[:100]
                    if isinstance(step, dict) and isinstance(step.get("clip"), str) and step["clip"]
                ]
                sequences[name] = {
                    "name": name,
                    "id": file_id,
                    "description": _description(data),
                    "loop": bool(data.get("loop")),
                    "steps": steps,
                }

        known_clips = set(clips)
        for entry in sequences.values():
            entry["steps"] = [step for step in entry["steps"] if step in known_clips]
            if not entry["description"] and entry["steps"]:
                entry["description"] = "plays in order: " + " > ".join(entry["steps"][:5])

        catalog["clip"] = sorted(clips.values(), key=lambda e: e["name"].lower())
        catalog["sequence"] = sorted(
            (e for e in sequences.values() if e["steps"]), key=lambda e: e["name"].lower()
        )
    except Exception:  # catalog errors must never stop the chat
        logger.warning("[custom] Could not build the custom animation catalog.", exc_info=True)
        return empty_custom_catalog()

    logger.info(
        "[custom] Loaded custom animations: clips=%d, sequences=%d",
        len(catalog["clip"]),
        len(catalog["sequence"]),
    )
    return catalog


def build_custom_animation_prompt(catalog: dict[str, list[dict[str, Any]]] | None) -> str:
    """Prompt section for the LLM; says clearly that there are none if the catalog is empty."""
    catalog = catalog or {}
    if not any(catalog.get(kind) for kind in CUSTOM_KINDS):
        return "\n* No custom animations are currently available.\n* Do not use [CUSTOM:...] tags."

    lines = [
        "\n",
        "\nCUSTOM tags play a hand-made body animation (a clip, or a sequence of clips) "
        "starting at that exact point in your reply.",
        "\nSyntax: [CUSTOM:type:name]  (example: [CUSTOM:sequence:Look, shock, shy])",
        "\nThe type is clip or sequence; the name must be copied EXACTLY from the list below, "
        "including spaces and commas.",
        "\nUse a CUSTOM tag whenever one of the animations below clearly fits the mood or the "
        "moment of your reply (for example surprise, shyness, thinking); a plain neutral reply "
        f"needs none. Use at most {MAX_CUSTOM_TAGS_PER_REPLY} per reply and place each tag right "
        "before the words it belongs to.",
        "\nChoose names ONLY from this list:",
    ]
    for kind, title in (("sequence", "sequences"), ("clip", "clips")):
        entries = catalog.get(kind) or []
        if not entries:
            continue
        lines.append(f"\n{title}:")
        for entry in entries:
            text = entry["name"]
            if entry.get("description"):
                text += f" - {entry['description']}"
            if entry.get("loop"):
                text += " (repeats until the end of the reply)"
            lines.append(f"\n{text}")
    first_kind = "sequence" if catalog.get("sequence") else "clip"
    example = catalog[first_kind][0]["name"]
    lines.append(
        "\nNever invent other names. "
        f"Example (do not copy these words): [CUSTOM:{first_kind}:{example}] Oh... that was unexpected."
    )
    return "".join(lines)
