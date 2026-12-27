"""chat_server.models – Data models and type definitions."""

from dataclasses import dataclass, field

from pydantic import BaseModel


class MessageRequest(BaseModel):
    text: str
    source: str = "unknown"
    session_id: str | None = None


class MessageResponse(BaseModel):
    status: str
    message_id: str
    detail: str | None = None


@dataclass
class ScriptEvent:
    """A single event of the parsed LLM output (EXPRESSION, ANIMATION, VFX, MOTION or
    CUSTOM tag), with its position in the (tag-free) spoken text as a percentage
    (0-100). generate_and_play() converts percent -> seconds once the
    actual audio length is known (see chat_server/core.py) and sends the
    result as "script" in the start_animation WS payload to the client."""

    kind: str  # "expression" | "animation" | "vfx" | "motion" | "custom" | "pose" (beat mode) | "beat" (internal, expanded by the choreographer, never sent)
    name: str
    percent: float
    intensity: float | None = None  # only for kind="expression"
    raw: str | None = None  # original LLM term for kind="animation"/"vfx"/"custom" (debug/logging)
    system: str | None = None  # only for kind="vfx": "scene" | "particle" | "avatar"
    enabled: bool | None = None  # only for kind="motion": True = switch on, False = off
    custom_kind: str | None = None  # only for kind="custom": "clip" | "sequence"

    def to_payload(self, at_seconds: float) -> dict:
        """The dict that goes into the "script" list of POST /talk (-> start_animation).

        The base keys are the same for every kind; motion and custom events carry one
        extra key each ("enabled" / "kind") so existing consumers are unaffected."""
        payload = {
            "type": self.kind,
            "name": self.name,
            "at_seconds": at_seconds,
            "intensity": self.intensity,
            "system": self.system,
        }
        if self.kind == "motion":
            payload["enabled"] = bool(self.enabled)
        elif self.kind == "custom":
            payload["kind"] = self.custom_kind
        return payload


@dataclass
class LLMParsedOutput:
    speak_text: str = ""  # clean text: display, lip-sync, history
    # Like speak_text, but WITH Drama-3 stage directions ([warm and playful])
    # and paired word tags (<whisper>...</whisper>) at their position.
    # Intended for TTS only; empty when there is nothing to speak.
    tts_text: str = ""
    expression: str = "neutral"  # start expression (first EXPRESSION tag or default)
    emotion: str | None = None  # TTS-wide emotion (first EMOTION tag)
    emotion_intensity: float | None = None
    script: list[ScriptEvent] = field(default_factory=list)  # EXPRESSION/ANIMATION/VFX/MOTION/CUSTOM timeline
