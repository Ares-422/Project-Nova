"""Nova's mood: two values that persist across replies and fade back to a baseline.

valence: -1 (bad mood) .. +1 (good mood)
energy:  -1 (calm)     .. +1 (excited)

The [EMOTION:] tag of each reply nudges the values; no extra model call. The mood feeds
into the system prompt, the choreographer's pose/VFX choice and the idle face.
The baseline is a plain attribute, so a later relationship system can raise or lower it.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections.abc import Callable
from pathlib import Path

logger = logging.getLogger(__name__)

# Where each TTS emotion pulls the mood: (valence, energy).
_EMOTION_PULL = {
    "happy": (1.0, 0.5),
    "surprised": (0.3, 0.8),
    "calm": (0.3, -0.7),
    "angry": (-0.9, 0.8),
    "afraid": (-0.6, 0.5),
    "disgusted": (-0.7, 0.1),
    "sad": (-0.9, -0.5),
    "melancholic": (-0.6, -0.7),
}


def _clamp(value: float) -> float:
    return max(-1.0, min(1.0, value))


class Mood:
    def __init__(
        self,
        state_file: Path | None = None,
        *,
        baseline_valence: float = 0.2,
        baseline_energy: float = 0.0,
        half_life_minutes: float = 30.0,
        step: float = 0.15,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.state_file = Path(state_file) if state_file else None
        self.baseline_valence = _clamp(baseline_valence)
        self.baseline_energy = _clamp(baseline_energy)
        self.half_life_s = max(1.0, half_life_minutes * 60.0)
        self.step = max(0.0, min(1.0, step))
        self.clock = clock
        self._lock = threading.Lock()
        self.valence = self.baseline_valence
        self.energy = self.baseline_energy
        self.updated = clock()
        self._load()

    # ------------------------------------------------------------------ state
    def _decay(self) -> None:
        now = self.clock()
        keep = 0.5 ** (max(0.0, now - self.updated) / self.half_life_s)
        self.valence = self.baseline_valence + (self.valence - self.baseline_valence) * keep
        self.energy = self.baseline_energy + (self.energy - self.baseline_energy) * keep
        self.updated = now

    def current(self) -> tuple[float, float]:
        with self._lock:
            self._decay()
            return self.valence, self.energy

    def apply_emotion(self, emotion: str | None, intensity: float | None = None) -> None:
        """Move a small step towards the emotion of the last reply."""
        pull = _EMOTION_PULL.get((emotion or "").lower())
        if pull is None:
            return
        weight = self.step * (1.0 if intensity is None else max(0.0, min(1.0, intensity)))
        with self._lock:
            self._decay()
            self.valence = _clamp(self.valence + (pull[0] - self.valence) * weight)
            self.energy = _clamp(self.energy + (pull[1] - self.energy) * weight)
            self._save()

    # ------------------------------------------------------------------ effects
    def label(self) -> str:
        valence, energy = self.current()
        if valence > 0.4:
            return "excited" if energy > 0.25 else "content"
        if valence < -0.3:
            return "irritated" if energy > 0.25 else "down"
        if energy > 0.45:
            return "restless"
        return "sleepy" if energy < -0.45 else "balanced"

    def prompt_line(self) -> str:
        label = self.label()
        if label == "balanced":
            return ""
        return (
            f"\n\nYour current mood: {label}. Let it colour your tone subtly. "
            "Do not mention or explain the mood unless asked."
        )

    def energy_level(self) -> str:
        """Matches the energy field of the choreographer assets."""
        energy = self.current()[1]
        return "high" if energy > 0.3 else "low" if energy < -0.3 else "mid"

    def idle_expression(self) -> str:
        valence, _ = self.current()
        if valence > 0.45:
            return "happy"
        if valence < -0.35:
            return "sad"
        return "relaxed" if valence > 0.2 else "neutral"

    def snapshot(self) -> dict:
        valence, energy = self.current()
        return {"valence": round(valence, 2), "energy": round(energy, 2), "label": self.label()}

    # ------------------------------------------------------------------ persistence
    def _load(self) -> None:
        if not self.state_file or not self.state_file.is_file():
            return
        try:
            data = json.loads(self.state_file.read_text(encoding="utf-8"))
            self.valence = _clamp(float(data["valence"]))
            self.energy = _clamp(float(data["energy"]))
            self.updated = float(data["updated"])
        except (OSError, ValueError, KeyError, TypeError) as exc:
            logger.warning("[mood] State file unreadable, starting at the baseline: %s", exc)

    def _save(self) -> None:
        if not self.state_file:
            return
        try:
            self.state_file.parent.mkdir(parents=True, exist_ok=True)
            temp = self.state_file.with_suffix(".tmp")
            temp.write_text(
                json.dumps({"valence": self.valence, "energy": self.energy, "updated": self.updated}),
                encoding="utf-8",
            )
            os.replace(temp, self.state_file)
        except OSError as exc:
            logger.warning("[mood] Could not save state: %s", exc)
