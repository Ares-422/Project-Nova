"""Explicit memory commands in the user's own words: "remember that ..." / "forget ...".

Handled by rules, not by the LLM: deterministic, instant, and the strongest
signal a user can give. A remembered note is stored with the highest importance
and skips the grounding check (the user literally said it).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_LEAD = r"^(?:(?:hey|hi|ok|okay|nova)[,!\s]+)*(?:please\s+|can you\s+|could you\s+)?"
_REMEMBER_RE = re.compile(
    _LEAD + r"(?:remember|don'?t forget|do not forget|keep in mind|make a note)\s*(?:that|:)?\s+(.+)$",
    re.I | re.S,
)
_FORGET_RE = re.compile(
    _LEAD + r"(?:forget|erase|delete)\s+(?:about\s+|that\s+|what i said about\s+)?(.+)$",
    re.I | re.S,
)

# Present-tense forms for common verbs after "I" (regular rule below covers the rest).
_IRREGULAR_PRESENT = {"have": "has", "do": "does", "go": "goes", "am": "is", "are": "is"}
_KEEP_AS_IS = {
    "was",
    "had",
    "did",
    "went",
    "saw",
    "met",
    "got",
    "took",
    "made",
    "bought",
    "ran",
    "ate",
    "came",
    "gave",
    "found",
    "knew",
    "thought",
    "told",
    "said",
    "felt",
    "left",
    "lost",
    "won",
    "wrote",
    "read",
    "will",
    "would",
    "can",
    "could",
    "should",
    "must",
    "might",
    "may",
    "shall",
    "am",
    "'m",
}


@dataclass(frozen=True)
class MemoryCommand:
    kind: str  # "remember" | "forget"
    text: str  # remember: third-person note; forget: the search phrase


def _present(verb: str) -> str:
    low = verb.lower()
    if low in _KEEP_AS_IS or low.endswith("ed"):
        return verb
    if low in _IRREGULAR_PRESENT:
        return _IRREGULAR_PRESENT[low]
    if re.search(r"(s|sh|ch|x|z|o)$", low):
        return verb + "es"
    if re.search(r"[^aeiou]y$", low):
        return verb[:-1] + "ies"
    return verb + "s"


def to_third_person(text: str) -> str:
    """'I have an exam and my sister lives in Hamburg' -> 'User has an exam and User's sister lives in Hamburg'."""
    t = re.sub(r"\s+", " ", text).strip().rstrip(".!?")
    t = re.sub(r"\bI'm\b|\bIm\b", "User is", t, flags=re.I)
    t = re.sub(r"\bI've\b", "User has", t, flags=re.I)
    t = re.sub(r"\bI'll\b", "User will", t, flags=re.I)
    t = re.sub(r"\bI'd\b", "User would", t, flags=re.I)
    t = re.sub(r"\bI (?:don't|do not)\b", "User does not", t, flags=re.I)
    t = re.sub(r"\bI (?:can't|cannot)\b", "User cannot", t, flags=re.I)
    t = re.sub(r"\bI\s+([A-Za-z']+)", lambda m: "User " + _present(m[1]), t)
    t = re.sub(r"\b(?:myself|me)\b", "User", t, flags=re.I)
    t = re.sub(r"\b(?:my|mine)\b", "User's", t, flags=re.I)
    t = re.sub(r"\bI\b", "User", t)
    return t.strip()


def parse_command(text: str) -> MemoryCommand | None:
    """Detect "remember ..." / "forget ..." at the start of a user message."""
    raw = (text or "").strip()
    if not raw or len(raw) > 400:
        return None
    if m := _REMEMBER_RE.match(raw):
        note = to_third_person(m[1])
        return MemoryCommand("remember", note) if note else None
    if m := _FORGET_RE.match(raw):
        phrase = re.sub(r"\s+", " ", m[1]).strip().rstrip(".!?")
        return MemoryCommand("forget", phrase) if phrase else None
    return None
