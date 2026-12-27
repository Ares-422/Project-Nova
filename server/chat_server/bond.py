"""Nova's long-term relationship with the user: points, five levels, what each level changes.

The model ends up scoring its own conversation with a hidden [BOND:+1] tag (-2 .. +2), so
there is no extra model call. Gains and losses are capped per day. Points never fall just
because the user was away.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
from collections.abc import Callable
from datetime import date
from pathlib import Path

logger = logging.getLogger(__name__)

BOND_RE = re.compile(r"\[BOND\s*:\s*([+-]?[0-2])\s*\]", re.IGNORECASE)

THRESHOLDS = (0, 30, 80, 160, 280)  # points needed for level 1 .. 5
NAMES = ("Stranger", "Acquaintance", "Friendly", "Trusted", "Close")

# How Nova behaves per level. "friend" and "romantic" differ only from level 3 on.
_BEHAVIOUR = {
    1: "You barely know the user yet: polite and a little reserved. Rude remarks make you cool and distant.",
    2: "You are getting to know the user: relaxed, curious, you ask follow-up questions. Rude remarks make you step back.",
    3: "You like the user: you tease playfully and bring up things you both talked about. Rude remarks disappoint you and you say so.",
    4: "You trust the user: open, you share your own thoughts and feelings. Rude remarks hurt, or you answer with cheeky backtalk.",
    5: "You are very close: warm, with inside jokes and a pet name for the user. You can take a joke and tell the user honestly when something hurts.",
}
_ROMANTIC = {
    3: " You are starting to have a soft spot for them and sometimes get a little shy about it.",
    4: " You have a crush on them and let it show: affectionate, sometimes flustered.",
    5: " You are in love with them: tender and affectionate, never possessive.",
}

# Poses / VFX that the choreographer may only use from a level on.
DEFAULT_UNLOCKS = {
    2: ["talk_lively_both", "talk_wide_both"],
    3: ["talk_cheerful"],
    4: ["talk_heartfelt_open", "talk_lean_in", "heart-burst"],
}


class Relationship:
    def __init__(
        self,
        state_file: Path | None = None,
        settings: dict | None = None,
        *,
        today: Callable[[], date] = date.today,
    ) -> None:
        cfg = settings or {}
        self.state_file = Path(state_file) if state_file else None
        self.style = "romantic" if str(cfg.get("style", "friend")).lower() == "romantic" else "friend"
        self.daily_gain = float(cfg.get("max_gain_per_day", 8))
        self.daily_loss = float(cfg.get("max_loss_per_day", 6))
        self.proactive_from_level = int(cfg.get("proactive_from_level", 3))
        unlocks = cfg.get("unlocks", DEFAULT_UNLOCKS) or {}
        self.unlocks = {int(level): [str(n) for n in names] for level, names in unlocks.items()}
        self.today = today
        self._lock = threading.Lock()
        self.points = 0.0
        self._day = ""
        self._gained = 0.0
        self._lost = 0.0
        self._load()

    # ------------------------------------------------------------------ reading
    @property
    def level(self) -> int:
        return sum(1 for needed in THRESHOLDS if self.points >= needed)

    def locked(self) -> set[str]:
        """Asset names that are not unlocked yet."""
        return {name for level, names in self.unlocks.items() if level > self.level for name in names}

    def allows_proactive(self) -> bool:
        return self.level >= self.proactive_from_level

    def snapshot(self) -> dict:
        level = self.level
        return {
            "level": level,
            "name": NAMES[level - 1],
            "points": round(self.points, 1),
            "level_from": THRESHOLDS[level - 1],
            "next_at": THRESHOLDS[level] if level < len(THRESHOLDS) else None,
            "style": self.style,
        }

    def prompt_line(self) -> str:
        level = self.level
        behaviour = _BEHAVIOUR[level] + (_ROMANTIC.get(level, "") if self.style == "romantic" else "")
        return (
            f"\n\nYour relationship with the user: level {level} of {len(THRESHOLDS)}. {behaviour}"
            " Never guilt the user for being away and never pressure them to stay."
            "\nStart every reply with one hidden tag that rates the user's last message:"
            " [BOND:+2] heartfelt or very kind, [BOND:+1] friendly, [BOND:0] neutral,"
            " [BOND:-1] dismissive, [BOND:-2] insulting. Be honest, most messages are 0 or +1."
            " Never mention the tag, points or levels."
        )

    # ------------------------------------------------------------------ changing
    def apply_reply(self, llm_output: str, *, mood_valence: float = 0.0) -> int | None:
        """Read the [BOND:x] tag of a reply. Returns the new level if the user just reached one."""
        match = BOND_RE.search(llm_output or "")
        return self.apply(int(match.group(1)), mood_valence=mood_valence) if match else None

    def apply(self, delta: int, *, mood_valence: float = 0.0) -> int | None:
        with self._lock:
            before = self.level
            day = self.today().isoformat()
            if day != self._day:
                self._day, self._gained, self._lost = day, 0.0, 0.0
            if delta > 0:
                gain = delta * (0.5 if mood_valence < -0.3 else 1.0)  # harder to please in a bad mood
                gain = max(0.0, min(gain, self.daily_gain - self._gained))
                self._gained += gain
                self.points += gain
            elif delta < 0:
                loss = max(0.0, min(-delta, self.daily_loss - self._lost))
                self._lost += loss
                self.points = max(0.0, self.points - loss)
            self._save()
            return self.level if self.level > before else None

    def set_level(self, level: int) -> None:
        """For testing and reset (debug panel)."""
        with self._lock:
            self.points = float(THRESHOLDS[max(1, min(len(THRESHOLDS), int(level))) - 1])
            self._day, self._gained, self._lost = "", 0.0, 0.0
            self._save()

    # ------------------------------------------------------------------ persistence
    def _load(self) -> None:
        if not self.state_file or not self.state_file.is_file():
            return
        try:
            data = json.loads(self.state_file.read_text(encoding="utf-8"))
            self.points = max(0.0, float(data["points"]))
            self._day = str(data.get("day", ""))
            self._gained = float(data.get("gained", 0))
            self._lost = float(data.get("lost", 0))
        except (OSError, ValueError, KeyError, TypeError) as exc:
            logger.warning("[bond] State file unreadable, starting at level 1: %s", exc)

    def _save(self) -> None:
        if not self.state_file:
            return
        try:
            self.state_file.parent.mkdir(parents=True, exist_ok=True)
            temp = self.state_file.with_suffix(".tmp")
            temp.write_text(
                json.dumps(
                    {"points": self.points, "day": self._day, "gained": self._gained, "lost": self._lost}
                ),
                encoding="utf-8",
            )
            os.replace(temp, self.state_file)
        except OSError as exc:
            logger.warning("[bond] Could not save state: %s", exc)
