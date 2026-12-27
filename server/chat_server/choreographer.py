"""chat_server.choreographer - the "director" of the BEAT mode (POC).

The 8B model is the ACTOR: it writes text, [EMOTION]/[EXPRESSION] and at most a few
tiny [BEAT:word] tags. This module is the DIRECTOR: it turns the beats (plus text
patterns and the emotion) into concrete, conflict-free events for the front end:

    pose    held body pose (new script event type "pose")
    custom  custom clip / sequence (leads the body INSTEAD of a pose)
    motion  motion blocks, gaze + head layer (switched on AND off again here)
    vfx     max. one effect per beat (scene | particle | avatar)

Layer rules (see character_files/modules/asset_registry.yaml for the assets):

    face   LLM only (EMOTION/EXPRESSION); a beat only fills it when the LLM left it neutral
    gaze   motion blocks, server decides
    head   motion blocks, server decides
    body   ONE leader per beat: a clip/sequence OR a pose. Poses are held across
           sentences until the next beat, and released to 'neutral' after a while.
    fx     max. 1 VFX per beat, cooldown, max. per reply, never the same twice in a row

Priority when two things want the same slot:  LLM tag  >  beat  >  text pattern  >  micro motion.

Timing: this runs right after parse_llm_output(), i.e. BEFORE the TTS length is known, so
seconds are estimated from the text length (layers.chars_per_second). Events keep the
usual "percent" position; generate_and_play() converts them with the real duration.
"""

from __future__ import annotations

import json
import logging
import random
import re
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from chat_server.models import LLMParsedOutput, ScriptEvent
from process.llm_funcs.shared.beat_registry import Asset, BeatConfig

logger = logging.getLogger(__name__)

__all__ = ["Choreographer", "Plan"]

_SENTENCE_RE = re.compile(r"[^.!?…\n]+(?:\.{2,}|[.!?…]+)?[\"')\]]*\s*|\n")
_ELLIPSIS_RE = re.compile(r"…|\.{3,}")
_HM_RE = re.compile(r"\b(?:h+m+|u+h+m*|e+r+m+|u+m+)\b", re.IGNORECASE)
_LAYER_OF_PREFIX = {"eyes": "gaze", "head": "head"}


@dataclass
class _Cand:
    asset: Asset
    name: str  # resolved name (vfx id / exact clip name / pose id / motion name)
    custom_kind: str | None = None

    @property
    def key(self) -> str:
        return f"{self.asset.kind}:{self.asset.system or ''}:{self.name}"


@dataclass
class Plan:
    """Result of one choreography run (also the metrics record)."""

    source: str = "none"  # llm | fallback | none
    beats: list[str] = field(default_factory=list)
    added: dict[str, int] = field(default_factory=dict)  # layer -> events
    patterns: int = 0
    micro: int = 0
    max_gap_s: float = 0.0
    est_seconds: float = 0.0
    intensity: float = 0.0
    notes: list[str] = field(default_factory=list)
    events: list[ScriptEvent] = field(default_factory=list)

    def to_dict(self) -> dict:
        d = {
            k: getattr(self, k)
            for k in (
                "source",
                "beats",
                "added",
                "patterns",
                "micro",
                "max_gap_s",
                "est_seconds",
                "intensity",
                "notes",
            )
        }
        d["events"] = [
            f"{e.kind}:{e.system + ':' if e.system else ''}{e.name}"
            f"{'' if e.enabled is None else ('+' if e.enabled else '-')}@{e.percent:.0f}%"
            for e in self.events
        ]
        return d


@dataclass
class _Slot:
    layer: str
    start: float
    end: float
    prio: int


_VFX_SYSTEMS = ("avatar", "particle", "scene")


class Choreographer:
    """Stateful per session: remembers the held pose, recent picks and the last VFX."""

    def __init__(
        self,
        cfg: BeatConfig,
        assets: list[Asset],
        *,
        available_poses: set[str] | None = None,
        rng: random.Random | None = None,
        clock: Callable[[], float] = time.monotonic,
        metrics_path: Path | None = None,
    ) -> None:
        self.cfg = cfg
        self.assets = assets
        self.available_poses = available_poses
        self.rng = rng or random.Random()
        self.clock = clock
        self.metrics_path = metrics_path

        self.pose: str | None = None
        self.pose_since: float = 0.0
        self.last_vfx_at: float = -1e9
        self.recent: dict[tuple[str, str], deque] = {}
        self.beat_history: deque = deque(maxlen=6)
        self.last_beat: str | None = None  # mood carried into untagged sentences
        self.locked: set[str] = set()  # assets the relationship level has not unlocked
        self.mood_energy: str | None = None  # "low" | "mid" | "high", set from chat_server.mood
        self._warned: set[str] = set()
        self.totals = {"replies": 0, "beats": 0, "fallback": 0, "events": 0, "micro": 0}

    # ------------------------------------------------------------------ config shortcuts
    def _s(self, section: str, key: str, default: Any) -> Any:
        return self.cfg.section(section).get(key, default)

    # ------------------------------------------------------------------ public
    def apply(
        self,
        parsed: LLMParsedOutput,
        *,
        vfx_catalog: dict | None = None,
        custom_catalog: dict | None = None,
        embedder: Any = None,
    ) -> Plan:
        """Replace the 'beat' events in parsed.script by concrete events (in place)."""
        plan = Plan()
        try:
            self._apply(parsed, plan, vfx_catalog or {}, custom_catalog or {}, embedder)
        except Exception as exc:  # the choreographer must NEVER break a reply
            logger.exception("[beats] choreographer failed, reply plays without beat events: %s", exc)
            parsed.script = [e for e in parsed.script if e.kind != "beat"]
        self._record(plan)
        return plan

    # ------------------------------------------------------------------ core
    def _apply(self, parsed, plan: Plan, vfx_catalog: dict, custom_catalog: dict, embedder: Any) -> None:
        text = parsed.speak_text or ""
        total = max(len(text), 1)
        cps = float(self._s("layers", "chars_per_second", 14))
        secs = max(1.0, len(text) / max(cps, 1.0))
        plan.est_seconds = round(secs, 1)

        def pct(sec: float) -> float:
            return max(0.0, min(100.0, sec / secs * 100.0))

        def sec_at(percent: float) -> float:
            return percent / 100.0 * secs

        sentences = self._sentences(text)
        beat_events = [e for e in parsed.script if e.kind == "beat"]
        parsed.script = [e for e in parsed.script if e.kind != "beat"]
        now = self.clock()

        # emotion strength of the whole reply
        emo = parsed.emotion_intensity
        plan.intensity = float(emo) if emo is not None else 0.0

        # ---- 1. which beat in which sentence ------------------------------------
        chosen: dict[int, tuple[str, float]] = {}  # sentence index -> (beat, percent)
        for ev in beat_events[: self.cfg.max_beats_per_reply]:
            idx = self._sentence_at(sentences, ev.percent / 100.0 * total)
            if idx is not None and idx not in chosen:
                chosen[idx] = (ev.name, ev.percent)
        if chosen:
            plan.source = "llm"
        elif self._s("liveliness", "fallback_classifier", True) and text.strip():
            fb = self._fallback(parsed, sentences, embedder)
            if fb:
                chosen[fb[0]] = (fb[1], sentences[fb[0]][0] / total * 100.0)
                plan.source = "fallback"
                plan.notes.append(f"fallback beat '{fb[1]}' ({fb[2]})")
        plan.beats = [b for _, (b, _p) in sorted(chosen.items())]
        # untagged sentences still get a pose and effects (they do not count as beats in the plan)
        filled = self._fill_sentences(parsed, sentences, chosen, total)

        # ---- 2. pose release after a long hold ----------------------------------
        events: list[ScriptEvent] = []
        slots: list[_Slot] = []
        max_hold = float(self._s("layers", "pose_max_hold_seconds", 45))
        if self.pose and now - self.pose_since > max_hold and "neutral" in self._pose_ids():
            events.append(ScriptEvent(kind="pose", name="neutral", percent=0.0, raw="release"))
            self.pose = None
            plan.notes.append("pose released to neutral")

        # ---- 3. beats -> recipes -------------------------------------------------
        anticip = float(self._s("layers", "anticipation_percent", 3))
        always_apply = bool(self._s("layers", "always_apply", False))
        vfx_in_reply = 0
        for idx, (beat, p) in sorted({**filled, **chosen}.items()):
            meta = self.cfg.beats.get(beat, {})
            sent_text = sentences[idx][2]
            inten = self._intensity(meta, parsed.emotion_intensity, sent_text)
            repeats = self._repeat_count(beat)
            if not always_apply and repeats >= int(self._s("layers", "escalate_after_repeats", 2)):
                inten = min(1.0, inten + 0.15)
                plan.notes.append(f"{beat}: repeated x{repeats + 1} -> escalate, fewer effects")
            self.last_beat = beat
            if idx in chosen:
                self.beat_history.append(beat)
                self.totals["beats"] += 1
            layers = meta.get("layers", {})

            # face: the LLM owns it - only fill it if it left it neutral
            if (
                parsed.expression == "neutral"
                and not any(e.kind == "expression" for e in parsed.script)
                and meta.get("expression")
                and meta["expression"] != "neutral"
            ):
                events.append(
                    ScriptEvent(
                        kind="expression",
                        name=meta["expression"],
                        percent=p,
                        intensity=round(inten, 2),
                        raw=f"beat:{beat}",
                    )
                )

            # body: ONE leader - clip/sequence OR pose
            body_done = False
            if self.rng.random() < float(layers.get("clip", 0)):
                c = self._pick(beat, "clip", ("clip", "sequence"), inten, meta, custom_catalog=custom_catalog)
                if c:
                    events.append(
                        ScriptEvent(
                            kind="custom",
                            name=c.name,
                            percent=p,
                            raw=f"beat:{beat}",
                            custom_kind=c.custom_kind,
                        )
                    )
                    dur = c.asset.duration or 2.5
                    slots.append(_Slot("body", sec_at(p), sec_at(p) + dur, 3))
                    self.pose = None  # a clip moves the whole body: pose state unknown now
                    body_done = True
            if not body_done and self.rng.random() < float(layers.get("pose", 0)):
                c = self._pick(beat, "pose", ("pose",), inten, meta)
                if c and c.name != self.pose:
                    events.append(ScriptEvent(kind="pose", name=c.name, percent=p, raw=f"beat:{beat}"))
                    self.pose, self.pose_since = c.name, now
                    body_done = True

            # gaze / head motion blocks, slightly BEFORE the body (anticipation)
            # (untagged sentences leave gaze/head to the punctuation patterns below)
            for layer in ("gaze", "head") if idx in chosen else ():
                if self.rng.random() < float(layers.get(layer, 0)):
                    c = self._pick(beat, layer, ("motion",), inten, meta, asset_layer=layer)
                    if c:
                        self._add_motion(
                            events, slots, c, max(0.0, p - anticip), sec_at, pct, prio=3, raw=f"beat:{beat}"
                        )

            # fx: up to `vfx_per_beat` effects, one per system (+ cooldown / per-reply cap unless always_apply)
            vfx_p = float(layers.get("vfx", 0)) * (1.0 if always_apply or repeats < 2 else 0.3)
            if (
                (always_apply or vfx_in_reply < int(self._s("layers", "vfx_max_per_reply", 2)))
                and (always_apply or inten >= float(self._s("layers", "vfx_min_intensity", 0.45)))
                and (
                    always_apply
                    or now - self.last_vfx_at >= float(self._s("layers", "vfx_cooldown_seconds", 9))
                )
                and (always_apply or self.rng.random() < vfx_p)
            ):
                wanted = max(1, int(self._s("layers", "vfx_per_beat", 1)))
                added = 0
                for system in self.rng.sample(_VFX_SYSTEMS, len(_VFX_SYSTEMS)):
                    if added >= wanted:
                        break
                    c = self._pick(
                        beat, f"fx_{system}", ("vfx",), inten, meta, vfx_catalog=vfx_catalog, system=system
                    )
                    if c:
                        events.append(
                            ScriptEvent(
                                kind="vfx",
                                name=c.name,
                                percent=p,
                                intensity=round(inten, 2),
                                raw=f"beat:{beat}",
                                system=c.asset.system,
                            )
                        )
                        self.last_vfx_at = now
                        vfx_in_reply += 1
                        added += 1

        # ---- 4. text patterns (never override a beat sentence) -------------------
        if self._s("liveliness", "enabled", True) and self._s("liveliness", "text_patterns", True):
            base_int = plan.intensity or 0.6
            for idx, (start, end, s) in enumerate(sentences):
                if idx in chosen:
                    continue
                plan.patterns += self._patterns(
                    s, start, end, total, base_int, events, slots, sec_at, pct, plan
                )

        # ---- 5. density regulator -----------------------------------------------
        if self._s("liveliness", "enabled", True):
            plan.micro = self._fill_gaps(events, slots, secs, sec_at, pct)

        # ---- 6. finish -------------------------------------------------------------
        events = [e for e in events]
        plan.events = sorted(events, key=lambda e: e.percent)
        parsed.script.extend(plan.events)
        parsed.script.sort(key=lambda e: e.percent)
        for e in plan.events:
            layer = {"pose": "body", "custom": "body", "vfx": "fx", "expression": "face"}.get(
                e.kind, _LAYER_OF_PREFIX.get(e.name.split(".")[0], "motion") if e.kind == "motion" else e.kind
            )
            if e.kind == "motion" and not e.enabled:
                continue
            plan.added[layer] = plan.added.get(layer, 0) + 1
        times = sorted(
            [0.0, secs]
            + [
                sec_at(e.percent)
                for e in plan.events
                if e.kind != "expression" and not (e.kind == "motion" and not e.enabled)
            ]
        )
        plan.max_gap_s = round(max((b - a) for a, b in zip(times, times[1:], strict=False)), 1)

    # ------------------------------------------------------------------ helpers: text
    @staticmethod
    def _sentences(text: str) -> list[tuple[int, int, str]]:
        out = []
        for m in _SENTENCE_RE.finditer(text):
            if m.group(0).strip():
                out.append((m.start(), m.end(), m.group(0).strip()))
        if not out and text.strip():
            out.append((0, len(text), text.strip()))
        return out

    @staticmethod
    def _sentence_at(sentences: list, char_pos: float) -> int | None:
        if not sentences:
            return None
        for i, (_s, e, _t) in enumerate(sentences):
            if char_pos < e:
                return i
        return len(sentences) - 1

    def _intensity(self, meta: dict, emo: float | None, sentence: str) -> float:
        base = float(meta.get("base", 0.6))
        v = base if emo is None else 0.5 * base + 0.5 * float(emo)
        if sentence.rstrip().endswith("!"):
            v += 0.15
        if _ELLIPSIS_RE.search(sentence):
            v -= 0.1
        return max(0.0, min(1.0, v))

    def _repeat_count(self, beat: str) -> int:
        n = 0
        for b in reversed(self.beat_history):
            if b != beat:
                break
            n += 1
        return n

    def _fill_sentences(self, parsed, sentences: list, chosen: dict, total: int) -> dict:
        """A beat for every sentence the LLM left untagged: '?' / '!' first, else the running mood."""
        if not self._s("liveliness", "every_sentence", False):
            return {}
        emo = (parsed.emotion or "").lower()
        by_emotion = next(
            (
                name
                for name, meta in self.cfg.beats.items()
                if emo in [str(x).lower() for x in meta.get("emotions", [])]
            ),
            None,
        )
        current = by_emotion or self.last_beat or str(self._s("liveliness", "default_beat", "thoughtful"))
        filled: dict[int, tuple[str, float]] = {}
        for idx, (start, _end, sentence) in enumerate(sentences):
            if idx in chosen:
                current = chosen[idx][0]
                continue
            tail = sentence.rstrip()[-2:]
            beat = "surprised" if "?!" in tail else "thoughtful" if "?" in tail else current
            if "!" in tail and beat in ("thoughtful", "sighing"):
                beat = "excited"
            if beat in self.cfg.beats:
                filled[idx] = (beat, start / total * 100.0)
        return filled

    # ------------------------------------------------------------------ fallback classifier
    def _fallback(self, parsed, sentences, embedder) -> tuple[int, str, str] | None:
        """No beat from the LLM: derive ONE from embedder similarity or the emotion label."""
        if not sentences:
            return None
        if embedder is not None:
            try:
                names = list(self.cfg.beats)
                descr = [f"{n}: {self.cfg.beats[n].get('hint', '')}" for n in names]
                import numpy as np

                vb = np.asarray(embedder.encode(descr, normalize_embeddings=True))
                vs = np.asarray(embedder.encode([s[2] for s in sentences], normalize_embeddings=True))
                sim = vs @ vb.T
                i, j = np.unravel_index(int(np.argmax(sim)), sim.shape)
                if float(sim[i, j]) >= float(self._s("liveliness", "embedder_threshold", 0.38)):
                    return int(i), names[int(j)], f"embedder {float(sim[i, j]):.2f}"
            except Exception as exc:
                logger.debug("[beats] embedder fallback failed: %s", exc, exc_info=True)
        emo = (parsed.emotion or "").lower()
        if emo and emo != "calm" and (parsed.emotion_intensity or 0.0) >= 0.5:
            for name, meta in self.cfg.beats.items():
                if emo in [str(x).lower() for x in meta.get("emotions", [])]:
                    # the sentence that carries the emotion most: last '!' or '?' sentence, else the first
                    idx = next((i for i, s in enumerate(sentences) if s[2].rstrip().endswith("!")), 0)
                    return idx, name, f"emotion {emo}"
        return None

    # ------------------------------------------------------------------ helpers: assets
    def _pose_ids(self) -> set[str]:
        return (
            self.available_poses
            if self.available_poses is not None
            else {a.name for a in self.assets if a.kind == "pose"}
        )

    def _warn_once(self, key: str, msg: str) -> None:
        if key not in self._warned:
            self._warned.add(key)
            logger.warning("[beats] %s", msg)

    def _resolve(self, a: Asset, vfx_catalog: dict, custom_catalog: dict) -> list[_Cand]:
        """Asset -> concrete candidates that really exist on this machine."""
        if a.kind == "pose":
            if self.available_poses is not None and a.name not in self.available_poses:
                self._warn_once(
                    f"pose:{a.name}", f"pose '{a.name}' not found in server_animation/poses - skipped"
                )
                return []
            return [_Cand(a, a.name)]
        if a.kind == "motion":
            return [_Cand(a, a.name)]
        if a.kind in ("clip", "sequence"):
            entries = custom_catalog.get(a.kind) or []
            want = re.sub(r"[\W_]+", "", a.name.lower())
            for e in entries:
                if (
                    re.sub(r"[\W_]+", "", str(e.get("name", "")).lower()) == want
                    or str(e.get("id", "")).lower() == a.name.lower()
                ):
                    return [_Cand(a, e["name"], a.kind)]
            if custom_catalog:
                self._warn_once(
                    f"{a.kind}:{a.name}", f"{a.kind} '{a.name}' not found in the Animations tab - skipped"
                )
            return []
        if a.kind == "vfx":
            entries = (vfx_catalog or {}).get(a.system or "") or []
            out = []
            for e in entries:
                eid = str(e.get("id", ""))
                if a.name:
                    if eid == a.name:
                        out.append(_Cand(a, eid))
                    continue
                hay = f"{eid} {e.get('label', '')} {e.get('description', '')}".lower()
                if any(k in hay for k in a.exclude):
                    continue
                if any(k in hay for k in a.match):
                    out.append(_Cand(a, eid))
            return out
        return []

    def _pick(
        self,
        beat: str,
        hist_layer: str,
        kinds: tuple,
        inten: float,
        meta: dict,
        *,
        asset_layer: str | None = None,
        custom_catalog: dict | None = None,
        vfx_catalog: dict | None = None,
        system: str | None = None,
    ) -> _Cand | None:
        """Pick one asset for (beat, layer): intensity window -> existing -> not recently used -> energy-weighted."""
        pool = [
            a
            for a in self.assets
            if a.kind in kinds
            and beat in a.beats
            and (asset_layer is None or a.layer == asset_layer)
            and (system is None or a.system == system)
        ]
        if not pool:
            return None
        inside = [a for a in pool if a.intensity[0] <= inten <= a.intensity[1]]
        if not inside:  # nothing fits the exact intensity -> take the closest ranges

            def dist(a: Asset) -> float:
                return min(abs(inten - a.intensity[0]), abs(inten - a.intensity[1]))

            best = min(dist(a) for a in pool)
            inside = [a for a in pool if dist(a) <= best + 1e-9]
        cands: list[_Cand] = []
        for a in inside:
            cands.extend(self._resolve(a, vfx_catalog or {}, custom_catalog or {}))
        cands = [c for c in cands if c.name not in self.locked]
        if not cands:
            return None
        hist = self.recent.setdefault(
            (beat, hist_layer), deque(maxlen=int(self._s("layers", "history_size", 3)))
        )
        fresh = [c for c in cands if c.key not in hist]
        if not fresh:  # everything used recently: only avoid the very last one
            last = hist[-1] if hist else None
            fresh = [c for c in cands if c.key != last] or cands
        want = meta.get("energy", "mid")
        weights = [
            (2.0 if c.asset.energy == want else 1.0) * (1.6 if c.asset.energy == self.mood_energy else 1.0)
            for c in fresh
        ]
        choice = self.rng.choices(fresh, weights=weights, k=1)[0]
        hist.append(choice.key)
        return choice

    # ------------------------------------------------------------------ motion placement
    def _free(self, slots: list[_Slot], layer: str, start: float, end: float, spacing: float) -> bool:
        """No overlap on the same layer and not two motion starts closer than `spacing`."""
        for s in slots:
            if s.layer == layer and start < s.end and end > s.start:
                return False
            if (
                s.layer in ("gaze", "head")
                and layer in ("gaze", "head")
                and abs(s.start - start) < spacing
                and s.layer == layer
            ):
                return False
        return True

    def _add_motion(self, events, slots, c: _Cand, p_on: float, sec_at, pct, *, prio: int, raw: str) -> bool:
        layer = c.asset.layer
        start = sec_at(p_on)
        dur = c.asset.duration or 1.5
        spacing = float(self._s("liveliness", "min_motion_spacing", 1.3))
        existing = [s for s in slots if s.layer == layer]
        for s in existing:  # conflict: higher/equal priority wins, later one is dropped
            if start < s.end and start + dur > s.start and s.prio >= prio:
                return False
        if not self._free([s for s in slots if s.prio >= prio], layer, start, start + dur, spacing):
            return False
        for s in [s for s in existing if start < s.end and start + dur > s.start]:
            slots.remove(s)
        p_off = pct(start + dur)
        events.append(ScriptEvent(kind="motion", name=c.name, percent=p_on, enabled=True, raw=raw))
        events.append(
            ScriptEvent(
                kind="motion", name=c.name, percent=max(p_off, min(100.0, p_on + 1.0)), enabled=False, raw=raw
            )
        )
        slots.append(_Slot(layer, start, start + dur, prio))
        return True

    def _motion_asset(self, name: str) -> Asset | None:
        return next((a for a in self.assets if a.kind == "motion" and a.name == name), None)

    # ------------------------------------------------------------------ text patterns
    def _patterns(
        self, s: str, start: int, end: int, total: int, inten: float, events, slots, sec_at, pct, plan: Plan
    ) -> int:
        """'...' -> look away + head dip, '?' -> head tilt, '!' -> nod + wide eyes, 'hm' -> look up."""
        n = 0

        def put(name: str, char_pos: float, prio: int = 2) -> None:
            nonlocal n
            a = self._motion_asset(name)
            if a is None:
                return
            if self._add_motion(
                events, slots, _Cand(a, name), char_pos / total * 100.0, sec_at, pct, prio=prio, raw="pattern"
            ):
                n += 1

        m = _ELLIPSIS_RE.search(s)
        if m:
            pos = start + m.start()
            put(self.rng.choice(["eyes.look_away", "eyes.look.down"]), pos)
            put("head.dip", pos + 1)
        if s.rstrip().endswith("?") or "?" in s:
            put(self.rng.choice(["head.tilt.left", "head.tilt.right"]), start + max(0, s.find("?") - 12))
        if s.rstrip().endswith("!") and inten >= 0.4:
            pos = start + s.rfind("!")
            put("head.nod.double" if inten >= 0.6 else "head.nod.small", pos - 6)
            if inten >= 0.7:
                put("eyes.widen", pos - 8)
        h = _HM_RE.search(s)
        if h:
            put(self.rng.choice(["eyes.look.up_left", "eyes.look.up_right"]), start + h.start())
            put(self.rng.choice(["head.tilt.left", "head.tilt.right"]), start + h.end())
        return n

    # ------------------------------------------------------------------ density regulator
    def _fill_gaps(self, events, slots, secs: float, sec_at, pct) -> int:
        max_gap = float(self._s("liveliness", "max_gap_seconds", 5.5))
        cap = int(self._s("liveliness", "max_motions_per_reply", 8))
        micro_names = [n for n in self._s("liveliness", "micro_motions", []) if self._motion_asset(n)]
        if not micro_names:
            return 0
        added = 0
        for _ in range(12):
            on_events = [
                e for e in events if e.kind in ("pose", "custom", "vfx") or (e.kind == "motion" and e.enabled)
            ]
            if sum(1 for e in on_events if e.kind == "motion") >= cap:
                break
            times = sorted([0.0, secs] + [sec_at(e.percent) for e in on_events])
            gaps = sorted(((b - a, a, b) for a, b in zip(times, times[1:], strict=False)), reverse=True)
            size, a, b = gaps[0]
            if size <= max_gap:
                break
            mid = a + size / 2.0
            names = micro_names[:]
            self.rng.shuffle(names)
            placed = False
            for name in names:
                asset = self._motion_asset(name)
                if self._add_motion(
                    events, slots, _Cand(asset, name), pct(mid), sec_at, pct, prio=1, raw="micro"
                ):
                    added += 1
                    placed = True
                    break
            if not placed:
                break
        self.totals["micro"] += added
        return added

    # ------------------------------------------------------------------ metrics
    def _record(self, plan: Plan) -> None:
        self.totals["replies"] += 1
        self.totals["events"] += len(plan.events)
        if plan.source == "fallback":
            self.totals["fallback"] += 1
        if self._s("metrics", "log_line", True):
            logger.info(
                "[beats] src=%s beats=%s added=%s patterns=%d micro=%d max_gap=%.1fs est=%.1fs int=%.2f %s",
                plan.source,
                plan.beats,
                plan.added,
                plan.patterns,
                plan.micro,
                plan.max_gap_s,
                plan.est_seconds,
                plan.intensity,
                "; ".join(plan.notes),
            )
        path = self.metrics_path
        if path:
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("a", encoding="utf-8") as f:
                    f.write(
                        json.dumps({"t": round(time.time(), 1), **plan.to_dict()}, ensure_ascii=False) + "\n"
                    )
            except (OSError, TypeError, ValueError) as exc:
                logger.debug("[beats] metrics write failed: %s", exc)
