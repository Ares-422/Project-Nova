"""Decides when Nova may start a conversation on her own.

Pure logic without I/O, so every rule can be tested with a fake clock. The background
task in core.py asks `due()` and, if it returns True, queues `instruction()`.
"""

from __future__ import annotations

import random
import time
from collections.abc import Callable
from datetime import datetime


def _minutes(value: str) -> int:
    hours, _, minutes = str(value).partition(":")
    return (int(hours) * 60 + int(minutes or 0)) % (24 * 60)


class ProactiveSpeaker:
    def __init__(
        self,
        settings: dict | None = None,
        *,
        clock: Callable[[], float] = time.monotonic,
        rng: random.Random | None = None,
    ) -> None:
        cfg = settings or {}
        self.enabled = bool(cfg.get("enabled", False))
        self.min_idle = float(cfg.get("min_idle_minutes", 20)) * 60
        self.max_idle = max(self.min_idle, float(cfg.get("max_idle_minutes", 40)) * 60)
        self.daily_limit = int(cfg.get("max_per_day", 6))
        quiet = cfg.get("quiet_hours", ["23:00", "08:00"])
        self.quiet = (_minutes(quiet[0]), _minutes(quiet[1])) if quiet else None
        self.clock = clock
        self.rng = rng or random.Random()
        self._day = None
        self._count = 0
        self.awaiting_reply = False  # she spoke last and nobody answered
        self._reset_timer()

    def _reset_timer(self) -> None:
        self._last_activity = self.clock()
        self._wait = self.rng.uniform(self.min_idle, self.max_idle)

    def user_active(self) -> None:
        self.awaiting_reply = False
        self._reset_timer()

    def turn_finished(self) -> None:
        self._reset_timer()

    def is_quiet(self, now: datetime) -> bool:
        if self.quiet is None or self.quiet[0] == self.quiet[1]:
            return False
        start, end = self.quiet
        minute = now.hour * 60 + now.minute
        return start <= minute < end if start < end else (minute >= start or minute < end)

    def due(self, now: datetime, *, busy: bool) -> bool:
        if self._day != now.date():
            self._day, self._count = now.date(), 0
        if not self.enabled or busy or self.awaiting_reply or self.is_quiet(now):
            return False
        if self._count >= self.daily_limit:
            return False
        return self.clock() - self._last_activity >= self._wait

    def mark_spoken(self) -> None:
        self._count += 1
        self.awaiting_reply = True
        self._reset_timer()

    def instruction(self, now: datetime) -> str:
        part = (
            "morning"
            if 5 <= now.hour < 11
            else "afternoon"
            if 11 <= now.hour < 17
            else "evening"
            if 17 <= now.hour < 23
            else "night"
        )
        opener = self.rng.choice(
            (
                "Say a short, friendly hello that fits the time of day.",
                "Ask about something you remember about the user, if you have anything; otherwise ask how they are.",
                "Share a small thought of your own and invite the user to reply.",
            )
        )
        return (
            f"(Internal note, not written by the user: it has been quiet for a while and it is {part}, "
            f"{now:%H:%M}. Start the conversation yourself. {opener} "
            "One or two sentences. Do not mention this note and do not reproach the user for being silent.)"
        )
