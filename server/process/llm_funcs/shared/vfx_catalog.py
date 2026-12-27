"""
shared/vfx_catalog.py - VFX catalog (scene/particle/avatar) for prompt + matching.

Loads the LLM-matchable effect IDs along with label/description from the local
client manifests (client/vfx/<system>/catalog.json + associated descriptor
files) and builds from them the prompt section that tells the LLM ALL available
VFX effects as [VFX:<system>:<id>].

Lives here (instead of in chat_server/vfx_match.py), because BOTH the system prompt
(process/llm_funcs/core/prompt_builder.py) AND the tag matching
(chat_server) need the same catalog. Per the dependency direction the prompt
builder must NEVER import from chat_server (always only
chat_server -> process), so the loader belongs here. chat_server imports
it from here.
"""

from __future__ import annotations

import itertools
import json
import logging
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

__all__ = [
    "VFX_SYSTEMS",
    "VFX_SYSTEM_LABELS",
    "load_vfx_catalog",
    "build_vfx_prompt",
    "build_vfx_rule_prompt",
    "build_vfx_tail_reminder",
    "pick_fallback_vfx",
]

VFX_SYSTEMS = ("scene", "particle", "avatar")

# Emotion -> matching effect PER SYSTEM. Used ONLY for the server fallback
# (see chat_server/utils.py#parse_llm_output) when the LLM itself did not
# deliver a valid [VFX:...] tag. All ids exist in the
# client manifests; if one is missing, pick_fallback_vfx falls back to an
# available effect.
_EMOTION_FALLBACK_VFX = {
    "happy": {"scene": "scene-vfx-emotion-joy", "particle": "heart-burst", "avatar": "happy_flowers"},
    "sad": {"scene": "scene-vfx-emotion-sadness", "particle": "rain-cloud", "avatar": "single_tear"},
    "angry": {"scene": "scene-vfx-emotion-anger", "particle": "rage-embers", "avatar": "angry"},
    "afraid": {"scene": "scene-vfx-emotion-fear", "particle": "fright-jolt", "avatar": "sweat_drop"},
    "disgusted": {"scene": "scene-vfx-emotion-disgust", "particle": "stink-miasma", "avatar": "stink_lines"},
    "melancholic": {"scene": "scene-vfx-emotion-grief", "particle": "gloom-wisps", "avatar": "gloom_lines"},
    "surprised": {"scene": "scene-vfx-emotion-excitement", "particle": "star-burst", "avatar": "shock_marks"},
    "calm": {"scene": "light-streak", "particle": "twinkle-shimmer", "avatar": "awkward-ellipsis"},
}

# Fallback effect per system when the emotion has no entry.
_SYSTEM_DEFAULT_VFX = {
    "scene": "light-streak",
    "particle": "twinkle-shimmer",
    "avatar": "awkward-ellipsis",
}

# Round-robin counter for the fallback: so that across multiple replies ALL three
# systems (scene/particle/avatar) occur - the model's choice does not cover that
# reliably. The pipeline worker processes jobs sequentially,
# so a simple counter without a lock suffices.
_fallback_system_cycle = itertools.cycle(VFX_SYSTEMS)

# Short explanation per system for the prompt (what the system part means).
VFX_SYSTEM_LABELS = {
    "scene": "full-screen background/overlay around the Avatar",
    "particle": "particle burst bound to the Avatar",
    "avatar": "face/body expression effect on the Avatar",
}

# system -> (subfolder under client/vfx, manifest file name)
_MANIFEST_RELPATHS = {
    "scene": ("scene", "catalog.json"),
    "particle": ("particle", "catalog.json"),
    "avatar": ("avatar", "catalog.json"),
}


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        with path.open(encoding="utf-8") as file:
            data = json.load(file)
    except (OSError, json.JSONDecodeError) as exc:
        logger.warning("[vfx] Could not read catalog file %s: %s", path, exc)
        return None
    return data if isinstance(data, dict) else None


def load_vfx_catalog(project_root: Path) -> dict[str, list[dict[str, str]]]:
    """Loads the LLM-matchable IDs, labels and descriptions from the
    client manifests. Missing/broken files are skipped (fail-soft)."""
    root = Path(project_root) / "client" / "vfx"
    catalog: dict[str, list[dict[str, str]]] = {system: [] for system in VFX_SYSTEMS}

    for system, (subdir, manifest_name) in _MANIFEST_RELPATHS.items():
        manifest = _read_json(root / subdir / manifest_name)
        if manifest is None:
            continue
        effects = manifest.get("effects")
        if not isinstance(effects, list):
            logger.warning("[vfx] Invalid effects list in %s", root / subdir / manifest_name)
            continue

        for item in effects:
            if not isinstance(item, str) or not item:
                continue
            if system == "scene":
                effect_id = item.replace("\\", "/").split("/", 1)[0]
                descriptor_path = root / "scene" / item
            elif system == "particle":
                effect_id = item
                descriptor_path = root / "particle" / "quark" / item / f"{item}.json"
            else:
                effect_id = item
                descriptor_path = root / "avatar" / item / f"{item}.json"

            descriptor = _read_json(descriptor_path)
            if descriptor is None:
                continue

            label = str(descriptor.get("name") or effect_id)
            description = str(descriptor.get("description") or "")
            if system == "particle":
                slot = descriptor.get("runtime_defaults", {}).get("slots", {}).get("particle_vfx", {})
                if isinstance(slot, dict):
                    label = str(slot.get("label") or label)
                    description = str(slot.get("description") or description)

            catalog[system].append(
                {
                    "id": effect_id,
                    "label": label,
                    "description": description,
                }
            )

    for entries in catalog.values():
        entries.sort(key=lambda entry: entry["id"])
    logger.info(
        "[vfx] Loaded VFX catalog: %s",
        ", ".join(f"{kind}={len(catalog[kind])}" for kind in VFX_SYSTEMS),
    )
    return catalog


def build_vfx_rule_prompt(catalog: dict[str, list[dict[str, str]]]) -> str:
    """Short, PROMINENT VFX mandatory rule for the START of the system prompt.

    Reason: small models follow instructions at the start of the prompt much
    more reliably than ones in the middle/at the end (the character-prompt rule
    'IMPORTANT EXPRESSION RULE' at the very top is followed, e.g., but the VFX block at
    the end of OUTPUT FORMAT is not). This rule therefore repeats the same
    mandatory requirement concisely at the start and points to the full effect list
    further below (build_vfx_prompt)."""
    total = sum(len(catalog.get(system) or []) for system in VFX_SYSTEMS)
    if not total:
        return ""
    return (
        "\n\nIMPORTANT VFX RULE:\n"
        "Every single reply MUST contain at least one [VFX:system:id] tag. "
        "This includes calm, neutral and serious replies - NEVER omit the tag "
        "just because the mood is quiet; for those pick a subtle effect "
        "instead. Add more [VFX:...] tags whenever the reply has several "
        "distinct emotional beats. Choose the effect from the meaning of the "
        "current sentence, not just its overall emotion; questions, surprise, "
        "anger, affection, confusion and sadness should look visibly different. "
        "The system is scene, particle or avatar; "
        "the id MUST be copied exactly from the available-VFX list further "
        "below. Put each [VFX:...] tag right before the words it belongs to.\n"
        "Example of a calm reply (do not copy these words): "
        "[VFX:avatar:awkward-ellipsis] That's... concerning. "
        "[VFX:particle:sweat-drop]"
    )


def build_vfx_tail_reminder(catalog: dict[str, list[dict[str, str]]]) -> str:
    """One-liner for the VERY LAST line of the system prompt.

    The last instruction directly before the user message has the
    strongest effect on small models (the actual effect list is further up in
    build_vfx_prompt). Here it only briefly reminds of the VFX requirement."""
    total = sum(len(catalog.get(system) or []) for system in VFX_SYSTEMS)
    if not total:
        return ""
    return (
        "\n\nFINAL CHECK before you finish: the reply must already contain at "
        "least one [VFX:system:id] tag. If it does not, add one now, using an "
        "id from the available-VFX list above (pick a subtle effect for calm "
        "or serious lines)."
    )


def pick_fallback_vfx(
    emotion: str | None,
    catalog: dict[str, list[dict[str, str]]],
    context: str | None = None,
) -> tuple[str, str] | None:
    """Chooses a (system, id) fallback effect for an emotion.

    Intended only for the server fallback: if the LLM did not deliver a valid
    [VFX:...] tag, a matching effect should still
    appear. The system is chosen round-robin (_fallback_system_cycle)
    so that scene/particle/avatar all occur across multiple replies.
    Context and emotion both influence the effect id; question wording uses
    curiosity/question effects instead of a generic calm effect.
    Returns None if no effects are loaded at all."""
    if not any(catalog.get(system) for system in VFX_SYSTEMS):
        return None

    # Round-robin pick the next system WITH effects (skip empty ones).
    chosen = None
    for _ in range(len(VFX_SYSTEMS)):
        candidate = next(_fallback_system_cycle)
        if catalog.get(candidate):
            chosen = candidate
            break
    if chosen is None:
        chosen = next(system for system in VFX_SYSTEMS if catalog.get(system))

    context_lower = (context or "").lower()
    context_pick: dict[str, str] = {}
    if "?" in context_lower or any(
        word in context_lower.split() for word in ("how", "what", "which", "why", "when", "where", "who")
    ):
        context_pick = {
            "scene": "scene-vfx-emotion-curiosity",
            "particle": "question-orbit",
            "avatar": "question_mark",
        }

    want_id = (
        context_pick.get(chosen)
        or _EMOTION_FALLBACK_VFX.get((emotion or "").lower(), {}).get(chosen)
        or _SYSTEM_DEFAULT_VFX.get(chosen)
    )
    entries = catalog.get(chosen) or []
    if any(entry["id"] == want_id for entry in entries):
        return chosen, want_id
    return chosen, entries[0]["id"]


def build_vfx_prompt(catalog: dict[str, list[dict[str, str]]]) -> str:
    """Prompt section for the LLM: lists ALL VFX effects (id + label)
    grouped by system, or clearly states that there are none."""
    total = sum(len(catalog.get(system) or []) for system in VFX_SYSTEMS)
    if not total:
        return "\n* No visual effects (VFX) are currently available.\n* Do not use [VFX:...] tags."

    lines = [
        "\n",
        "\nVFX tags trigger one visual effect at that exact point in your reply.",
        "\nSyntax: [VFX:system:id]  (example: [VFX:particle:heart-burst])",
        "\nThe first part is the system, the second part is the exact effect id.",
        "\nEffect ids use hyphens or underscores exactly as written below.",
        "\nUse VFX tags GENEROUSLY - they are a core part of your expression, "
        "not a rare special case. EVERY reply MUST contain at least one "
        "[VFX:...] tag, and use SEVERAL VFX tags in one reply when the mood "
        "shifts more than once.",
        "\nChoose ids ONLY from this complete list of available effects:",
    ]
    for system in VFX_SYSTEMS:
        entries = catalog.get(system) or []
        if not entries:
            continue
        lines.append(f"\n{system} ({VFX_SYSTEM_LABELS[system]}):")
        for entry in entries:
            label = entry.get("label") or entry.get("id")
            lines.append(f"\n{entry['id']} - {label}")
    lines.append(
        "\nNever invent other ids or systems, and never combine a system with "
        "an id that belongs to a different one. Always include at least one "
        "VFX tag, and add more whenever the reply has several distinct "
        "moments."
    )
    return "".join(lines)
