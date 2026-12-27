"""Mood, relationship level and proactive setup."""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING

import requests

from chat_server.bond import NAMES as BOND_NAMES
from chat_server.bond import Relationship
from chat_server.config import (
    PROJECT_ROOT,
)
from chat_server.mood import Mood
from chat_server.proactive import ProactiveSpeaker
from process.llm_funcs.shared.output_tags import EMOTION_RE
from process.vrm_func.vrm_ping import vrm_bond_up

from . import LOGGER_NAME

if TYPE_CHECKING:
    from .pipeline_runner import PipelineRunner


logger = logging.getLogger(LOGGER_NAME)


def _update_mood(r: PipelineRunner, llm_output: str) -> None:
    """Let the reply's [EMOTION:] tag move the mood."""
    match = EMOTION_RE.search(llm_output or "")
    if r.mood is not None and match:
        r.mood.apply_emotion(match.group(1), float(match.group(2)))


def _apply_bond(r: PipelineRunner) -> None:
    """Pass the relationship level on to mood, choreographer and prompt."""
    level = r.bond.level if r.bond else 1
    if r.mood is not None:
        base_valence, base_step = r.mood_base
        # Closer means happier by default, and what the user says hits harder.
        r.mood.baseline_valence = min(1.0, base_valence + 0.08 * (level - 1))
        r.mood.step = min(1.0, base_step * (1 + 0.15 * (level - 1)))
    get_beat_mode = getattr(r.ai_system, "get_beat_mode", None)
    beat_mode = get_beat_mode() if callable(get_beat_mode) else None
    if beat_mode:
        beat_mode[1].locked = r.bond.locked() if r.bond else set()
        if r.mood is not None:
            beat_mode[1].mood_energy = r.mood.energy_level()


async def _update_companion(r: PipelineRunner, llm_output: str, *, internal: bool) -> None:
    """After a reply: move mood and relationship, celebrate a new level."""
    _update_mood(r, llm_output)
    reached = None
    if r.bond is not None and not internal:  # only the user's messages are rated
        valence = r.mood.current()[0] if r.mood else 0.0
        reached = r.bond.apply_reply(llm_output, mood_valence=valence)
    _apply_bond(r)
    if reached:
        logger.info("[bond] Level %d reached (%s)", reached, BOND_NAMES[reached - 1])
        await r.manager.broadcast({"event": "bond_level_up", **r.bond.snapshot()})
        await asyncio.to_thread(vrm_bond_up, r.config.vrm_server_url, reached, BOND_NAMES[reached - 1])


def _avatar_connected(vrm_server_url: str) -> bool:
    try:
        response = requests.get(vrm_server_url.rstrip("/") + "/health", timeout=3)
        return int(response.json().get("vrm_clients", 0)) > 0
    except (requests.RequestException, ValueError, TypeError):
        return False


def _setup_companion(r: PipelineRunner) -> None:
    """Interrupt, mood and proactive settings from main_chat.yaml."""
    r.interrupt_enabled = bool(r.config.get("interrupt", True))
    mood_cfg = dict(r.config.get("mood") or {})
    if mood_cfg.pop("enabled", True):
        r.mood = Mood(
            PROJECT_ROOT / "character_files" / "state" / "mood.json",
            baseline_valence=float(mood_cfg.get("baseline_valence", 0.2)),
            baseline_energy=float(mood_cfg.get("baseline_energy", 0.0)),
            half_life_minutes=float(mood_cfg.get("half_life_minutes", 30)),
            step=float(mood_cfg.get("step", 0.15)),
        )
        r.mood_base = (r.mood.baseline_valence, r.mood.step)
    bond_cfg = dict(r.config.get("relationship") or {})
    if bond_cfg.get("enabled", True):
        r.bond = Relationship(PROJECT_ROOT / "character_files" / "state" / "bond.json", bond_cfg)
    if r.ai_system is not None:
        parts = [p.prompt_line for p in (r.bond, r.mood) if p is not None]
        r.ai_system.prompt_extra = lambda: "".join(line() for line in parts)
    _apply_bond(r)
    r.proactive = ProactiveSpeaker(r.config.get("proactive"))
