"""One chat turn: the interrupt signal and the latency timestamps.

A TurnContext is created per queued message and handed through the pipeline. Setting
`cancel` stops the reply at the next safe point (next token, before TTS, before /talk,
or during the pause while a sentence is playing).
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field


@dataclass
class TurnContext:
    msg_id: str
    internal: bool = False  # started by Nova herself, not by the user
    cancel: threading.Event = field(default_factory=threading.Event)
    idle_expression: str | None = None  # face the avatar returns to afterwards
    clock: Callable[[], float] = time.monotonic
    started: float = 0.0
    first_text: float | None = None  # seconds until the LLM delivered the first sentence
    first_audio: float | None = None  # seconds until the first /talk was sent
    tts_times: list[float] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.started = self.clock()

    @property
    def cancelled(self) -> bool:
        return self.cancel.is_set()

    def elapsed(self) -> float:
        return self.clock() - self.started

    def mark_text(self) -> None:
        if self.first_text is None:
            self.first_text = self.elapsed()

    def mark_audio(self) -> None:
        if self.first_audio is None:
            self.first_audio = self.elapsed()

    def latency(self) -> dict:
        def rounded(value: float | None) -> float | None:
            return None if value is None else round(value, 2)

        return {
            "first_text_s": rounded(self.first_text),
            "tts_avg_s": rounded(sum(self.tts_times) / len(self.tts_times)) if self.tts_times else None,
            "first_audio_s": rounded(self.first_audio),
            "total_s": rounded(self.elapsed()),
            "sentences": len(self.tts_times),
            "interrupted": self.cancelled,
        }

    def summary(self) -> str:
        data = self.latency()

        def seconds(value: float | None) -> str:
            return "-" if value is None else f"{value:.2f}s"

        return (
            f"turn {self.msg_id[:6]}: first text {seconds(data['first_text_s'])} | "
            f"tts avg {seconds(data['tts_avg_s'])} | first audio {seconds(data['first_audio_s'])} | "
            f"total {seconds(data['total_s'])} | {data['sentences']} chunk(s)"
            f"{' | interrupted' if data['interrupted'] else ''}"
        )
