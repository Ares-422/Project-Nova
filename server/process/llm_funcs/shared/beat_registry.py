"""
shared/beat_registry.py - config + asset registry for the BEAT mode (POC).

The beat mode replaces "the LLM picks from 200 VFX / clips / blocks" by
"the LLM picks ONE of ~12 beat words, the server picks the concrete assets":

    character_files/modules/beats.yaml           vocabulary, probabilities, liveliness settings
    character_files/modules/asset_registry.yaml  every pose / clip / motion / vfx with metadata

Lives in process/llm_funcs/shared (not chat_server) because the prompt builder needs the
beat vocabulary AND chat_server needs the registry (dependency direction is always
chat_server -> process). Pure python + yaml, no other project imports, fail-soft.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

__all__ = [
    "Asset",
    "BeatConfig",
    "load_beat_config",
    "load_asset_registry",
    "build_beat_prompt",
    "build_beat_tail_reminder",
    "MODULES_DIR",
]

MODULES_DIR = Path("character_files") / "modules"
_CACHE: dict[str, tuple[float, Any]] = {}

_UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})


def _read_yaml(path: Path) -> dict:
    """mtime-cached yaml read (edit the file, no restart needed). {} on any error."""
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return {}
    key = str(path)
    hit = _CACHE.get(key)
    if hit and hit[0] == mtime:
        return hit[1]
    import yaml

    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        if not isinstance(data, dict):
            data = {}
    except (OSError, ValueError, yaml.YAMLError) as exc:
        logger.warning("[beats] Could not read %s: %s", path, exc)
        data = {}
    _CACHE[key] = (mtime, data)
    return data


@dataclass(frozen=True)
class Asset:
    kind: str  # pose | clip | sequence | motion | vfx
    name: str  # pose id / motion name / clip display name / vfx id or ""
    layer: str  # body | gaze | head | fx
    beats: tuple[str, ...] = ()
    intensity: tuple[float, float] = (0.0, 1.0)
    energy: str = "mid"
    duration: float | None = None
    system: str | None = None  # vfx only
    match: tuple[str, ...] = ()  # vfx keywords
    exclude: tuple[str, ...] = ()  # vfx: ids/labels containing one of these are never candidates

    @property
    def key(self) -> str:
        return f"{self.kind}:{self.system or ''}:{self.name or '|'.join(self.match)}"


@dataclass
class BeatConfig:
    raw: dict = field(default_factory=dict)

    @property
    def enabled(self) -> bool:
        return bool(self.raw.get("enabled", False)) and bool(self.beats)

    @property
    def beats(self) -> dict[str, dict]:
        b = self.raw.get("beats") or {}
        return b if isinstance(b, dict) else {}

    def section(self, name: str) -> dict:
        s = self.raw.get(name) or {}
        return s if isinstance(s, dict) else {}

    @property
    def max_beats_per_reply(self) -> int:
        return int(self.raw.get("max_beats_per_reply", 3))

    def normalize(self, word: str) -> str | None:
        """' Shy ' / 'bashful' -> 'shy'; unknown -> None."""
        w = (word or "").strip().lower().translate(_UMLAUTS)
        w = re.sub(r"[^a-z_]", "", w)
        if w in self.beats:
            return w
        aliases = {str(k).lower().translate(_UMLAUTS): v for k, v in (self.raw.get("aliases") or {}).items()}
        a = aliases.get(w)
        return a if a in self.beats else None


def load_beat_config(project_root: Any) -> BeatConfig:
    return BeatConfig(_read_yaml(Path(project_root) / MODULES_DIR / "beats.yaml"))


def _pair(v: Any) -> tuple[float, float]:
    try:
        lo, hi = float(v[0]), float(v[1])
        return (min(lo, hi), max(lo, hi))
    except (TypeError, ValueError, IndexError, KeyError):
        return (0.0, 1.0)


def load_asset_registry(project_root: Any) -> list[Asset]:
    data = _read_yaml(Path(project_root) / MODULES_DIR / "asset_registry.yaml")
    out: list[Asset] = []
    for i, e in enumerate(data.get("assets") or []):
        try:
            kind = str(e["kind"]).lower()
            if kind not in ("pose", "clip", "sequence", "motion", "vfx"):
                raise ValueError(f"unknown kind {kind!r}")
            layer = e.get("layer") or {"pose": "body", "clip": "body", "sequence": "body", "vfx": "fx"}.get(
                kind
            )
            if not layer:
                raise ValueError("motion needs layer gaze|head")
            name = str(e.get("id") or e.get("name") or "")
            match = tuple(str(m).lower() for m in (e.get("match") or []))
            if not name and not match:
                raise ValueError("needs id/name or match")
            out.append(
                Asset(
                    kind=kind,
                    name=name,
                    layer=layer,
                    beats=tuple(str(b).lower() for b in (e.get("beats") or [])),
                    intensity=_pair(e.get("intensity", [0, 1])),
                    energy=str(e.get("energy", "mid")),
                    duration=(float(e["duration"]) if e.get("duration") is not None else None),
                    system=(str(e["system"]).lower() if e.get("system") else None),
                    match=match,
                    exclude=tuple(str(m).lower() for m in (e.get("exclude") or [])),
                )
            )
        except (KeyError, TypeError, ValueError, AttributeError) as exc:
            logger.warning("[beats] asset #%d in asset_registry.yaml ignored: %s (%r)", i, exc, e)
    return out


# --------------------------------------------------------------------------- prompt
def build_beat_prompt(cfg: BeatConfig) -> str:
    """Tiny prompt section. Deliberately short: an 8B model follows 12 words, not 200 ids."""
    if not cfg.enabled:
        return ""
    words = "\n".join(f"  {name} = {meta.get('hint', '')}" for name, meta in cfg.beats.items())
    n = cfg.max_beats_per_reply
    return (
        "\n### BODY LANGUAGE (BEAT) ###\n"
        "Put ONE beat tag at the START of every sentence: [BEAT:word].\n"
        f"Max {n} beat tags per reply, max one per sentence.\n"
        "Allowed words (exactly these, lowercase):\n"
        f"{words}\n"
        "Gestures, poses and effects are added automatically - do NOT write VFX, MOTION, CUSTOM or ANIMATION tags.\n"
        "Example: [EMOTION:happy 0.7] [EXPRESSION:happy 0.7] [BEAT:teasing] Well, did you miss me? "
        "[BEAT:embarrassed] I... I missed you a little too.\n"
    )


def build_beat_tail_reminder(cfg: BeatConfig) -> str:
    if not cfg.enabled:
        return ""
    return "\n(Reminder: use [BEAT:word] at the start of every sentence - e.g. [BEAT:teasing].)\n"
