"""LLM-based note extraction: prompt, JSON schema, tolerant parsing, grounding.

One place for everything that touches the model's output, so the rest of the
memory code only ever sees clean, validated operation dicts:

    {"op": "add|update|close", "kind": "fact|thread|person|moment", "text": "...",
     "subject": "...", "attr": "...", "due": "YYYY-MM-DD", "open_loop": bool}

Design rules (small local model):
- The model only sees USER messages (never its own replies) and the current notes.
- It copies the user's own date words ("friday"); dates are resolved in code.
- Output is constrained with a JSON schema (Ollama ``format``), but parsing stays
  tolerant, because the GitHub fallback only guarantees "some JSON".
"""

from __future__ import annotations

import json
import re
from datetime import datetime
from typing import Any

from . import dates
from .store import _words

VALID_KINDS = ("fact", "thread", "person", "moment")

# Root is an object: some constrained-decoding backends dislike a bare array.
OPS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "ops": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "op": {"type": "string", "enum": ["add", "update", "close"]},
                    "kind": {"type": "string", "enum": list(VALID_KINDS)},
                    "text": {"type": "string"},
                    "subject": {"type": "string"},
                    "attr": {"type": "string"},
                    "when": {"type": "string"},
                },
                "required": ["op", "kind", "text"],
            },
        }
    },
    "required": ["ops"],
}

_PAST_CUE_RE = re.compile(
    r"\b(was|were|had|did|went|felt|visited|saw|met|finished|passed|failed|ended|used to)\b", re.I
)
_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.I)


def build_prompt(user_messages: list[str], notepad_lines: list[str], now: datetime | None = None) -> str:
    """Instruction for the note-taking call. Contains no example note (small models copy them)."""
    now = now or datetime.now()
    notes = "\n".join(f"- {line}" for line in notepad_lines) or "(none yet)"
    messages = "\n".join(f"- {m}" for m in user_messages)
    return (
        "You keep short memory notes about the USER of a chat companion. "
        "Read ONLY the user messages below.\n"
        f"Today is {now.strftime('%A')} {now.date().isoformat()}.\n"
        'Return a JSON object {"ops": [...]}. Each op has:\n'
        "- op: add (new info), update (info that replaces an existing note), close (no longer true/over)\n"
        "- kind: fact, thread (ongoing topic), person, or moment (event)\n"
        '- text: ONE English sentence, max 20 words, third person, starting with "User" or a name '
        '(never "I" or "my")\n'
        "- subject and attr (optional): what the note is about and which property, as 1-2 lowercase "
        "words each; use the SAME subject/attr again when new info replaces old info\n"
        '- when (optional): for events only, copy the user\'s own date words (e.g. "friday", "in 3 days", '
        '"december 5")\n\n'
        "Rules:\n"
        "- Use only facts directly supported by the user text.\n"
        "- Ignore greetings, small talk, filler, role-play and anything about the assistant.\n"
        '- Prefer nothing over a weak guess. If there is nothing worth keeping return {"ops": []}.\n'
        "- For update and close, write the NEW (or ended) note text; do not repeat unchanged notes.\n\n"
        f"CURRENT NOTES:\n{notes}\n\n"
        f"USER MESSAGES:\n{messages}"
    )


def parse_operations(raw: str) -> list[dict[str, Any]]:
    """Extract the op list from model output. Accepts {"ops": [...]}, a bare array or fenced JSON."""
    text = _FENCE_RE.sub("", (raw or "").strip())
    for candidate in (text, _slice(text, "{", "}"), _slice(text, "[", "]")):
        if not candidate:
            continue
        try:
            parsed = json.loads(candidate)
        except (ValueError, TypeError):
            continue
        if isinstance(parsed, dict):
            parsed = parsed.get("ops", parsed.get("operations"))
        if isinstance(parsed, list):
            return [op for op in parsed if isinstance(op, dict)]
    return []


def _slice(text: str, open_ch: str, close_ch: str) -> str:
    start, end = text.find(open_ch), text.rfind(close_ch)
    return text[start : end + 1] if 0 <= start < end else ""


def _same_word(a: str, b: str) -> bool:
    """Loose match so "likes" (note) matches "like" (user) and "colour" matches "colours"."""
    if a == b:
        return True
    short, long_ = sorted((a, b), key=len)
    return len(short) >= 4 and long_.startswith(short) or a[:5] == b[:5]


def is_grounded(text: str, user_messages: list[str]) -> bool:
    """A note may only contain words the user actually said (>= 60%)."""
    said = {w for m in user_messages for w in _words(m)}
    content = _words(text) - {"user"}
    if not content:
        return False
    hits = sum(1 for w in content if any(_same_word(w, s) for s in said))
    return hits / len(content) >= 0.6


def normalize_operation(op: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    """Clean one raw op: lowercase enums, resolve ``when`` to ``due``, derive open_loop."""
    now = now or datetime.now()
    text = re.sub(r"\s+", " ", str(op.get("text") or "")).strip()
    out: dict[str, Any] = {
        "op": str(op.get("op", "")).lower().strip(),
        "kind": str(op.get("kind", "")).lower().strip(),
        "text": text,
    }
    if op.get("target"):
        out["target"] = re.sub(r"\s+", " ", str(op["target"])).strip()
    for key in ("subject", "attr"):
        value = re.sub(r"\s+", " ", str(op.get(key) or "")).strip().lower()[:40]
        if value:
            out[key] = value

    due = dates.resolve_when(op.get("when") or op.get("due"), now)
    if not due and out["op"] != "close":
        found = dates.find_date(text, now)  # model forgot `when`: look in the sentence itself
        due = found[0] if found else None
    if due:
        out["due"] = due
        if dates.is_upcoming(due, now) and not _PAST_CUE_RE.search(text):
            out["open_loop"] = True
    elif op.get("open_loop"):
        out["open_loop"] = True
    return out


def prepare_operations(
    raw: str,
    user_messages: list[str],
    now: datetime | None = None,
) -> tuple[list[dict[str, Any]], int]:
    """Parse + normalise + ground. Returns (kept_ops, dropped_count). ``close`` skips grounding."""
    parsed = parse_operations(raw)
    kept = []
    for op in parsed:
        norm = normalize_operation(op, now)
        if norm["op"] == "close" or is_grounded(norm["text"], user_messages):
            kept.append(norm)
    return kept, len(parsed) - len(kept)
