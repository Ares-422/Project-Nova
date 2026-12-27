"""Session notepad: the working memory of the CURRENT session.

After each substantial user message a small model proposes note operations
(see extractor.py). They land here, not in the long-term store:

- the notepad is shown in the prompt ("Session notes"), so Nova can use things
  said earlier in this session even after they scrolled out of the rolling window;
- it is written to disk after every change, so a crash loses nothing;
- at session end the surviving entries are promoted to the long-term store
  (through the same validation) and the file is cleared.

Entries use the same fields as store operations, so promotion is a plain
``MemoryStore.ingest_operations(notepad.to_operations())``.
"""

from __future__ import annotations

import json
import logging
import os
import threading
from pathlib import Path
from typing import Any

from .extractor import is_grounded
from .store import VALID_KINDS_SET, _clean, _word_count, _words, is_valid_note

logger = logging.getLogger(__name__)

_KEEP_FIELDS = ("kind", "text", "subject", "attr", "due", "open_loop", "importance")


class Notepad:
    def __init__(self, path: Path | None = None, max_lines: int = 15):
        self.path = Path(path) if path else None
        self.max_lines = max(3, int(max_lines))
        self._entries: list[dict[str, Any]] = []
        self._lock = threading.RLock()
        self.started_at = ""

    # ------------------------------------------------------------------ #
    #  Reading                                                             #
    # ------------------------------------------------------------------ #

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)

    def lines(self) -> list[str]:
        """Entry texts (with due date if known), oldest first."""
        with self._lock:
            return [self._line(e) for e in self._entries]

    @staticmethod
    def _line(entry: dict[str, Any]) -> str:
        due = entry.get("due")
        return f"{entry['text']} (due {due})" if due else entry["text"]

    def entries(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(e) for e in self._entries]

    def to_operations(self) -> list[dict[str, Any]]:
        """Entries as ``add`` ops for promotion into the long-term store."""
        with self._lock:
            return [{"op": "add", "source": "notepad", **e} for e in self._entries]

    # ------------------------------------------------------------------ #
    #  Writing                                                             #
    # ------------------------------------------------------------------ #

    def apply(self, operations: list[dict[str, Any]], user_messages: list[str]) -> dict[str, int]:
        """Apply validated ops. Anything invalid or not grounded in ``user_messages`` is skipped."""
        counts = {"added": 0, "updated": 0, "closed": 0, "skipped": 0}
        with self._lock:
            for op in operations:
                outcome = self._apply_one(op, user_messages)
                counts[outcome] += 1
            self._enforce_limit()
            if counts["added"] or counts["updated"] or counts["closed"]:
                self.save()
        return counts

    def _apply_one(self, op: dict[str, Any], user_messages: list[str]) -> str:
        action = str(op.get("op", "")).lower()
        kind = str(op.get("kind", "")).lower()
        text = _clean(op.get("text", ""))
        if action not in {"add", "update", "close"} or kind not in VALID_KINDS_SET:
            return "skipped"
        if action != "close" and (
            not text
            or _word_count(text) > 20
            or not is_valid_note(text)
            or not is_grounded(text, user_messages)
        ):
            return "skipped"

        index = self._find(op, _clean(op.get("target", "")) or text)
        if action == "close":
            if index is None:
                return "skipped"
            del self._entries[index]
            return "closed"
        entry = {k: op[k] for k in _KEEP_FIELDS if op.get(k) not in (None, "", False)}
        entry.update(kind=kind, text=text)
        if index is not None:
            if _clean(self._entries[index]["text"]).lower() == text.lower():
                return "skipped"  # nothing new
            self._entries[index] = entry  # same subject/attr or similar text: newer wins
            return "updated"
        if action == "update":
            self._entries.append(entry)
            return "updated"
        self._entries.append(entry)
        return "added"

    def _find(self, op: dict[str, Any], text: str) -> int | None:
        subject = _clean(op.get("subject", "")).lower()
        attr = _clean(op.get("attr", "")).lower()
        if subject and attr and subject not in {"user", "i", "me", "he", "she", "they", "it", "we", "you"}:
            for i, e in enumerate(self._entries):
                if e.get("subject") == subject and e.get("attr") == attr:
                    return i
        words = _words(text)
        for i, e in enumerate(self._entries):
            other = _words(e["text"])
            if _clean(e["text"]).lower() == text.lower():
                return i
            if words and other and len(words & other) / len(words | other) >= 0.6:
                return i
        return None

    def _enforce_limit(self) -> None:
        """Drop the oldest low-importance entries once over the limit."""
        while len(self._entries) > self.max_lines:
            victim = min(
                range(len(self._entries)),
                key=lambda i: (int(self._entries[i].get("importance") or 1), i),
            )
            del self._entries[victim]

    def remove_matching(self, query: str) -> int:
        """Drop entries matching a "forget ..." phrase (>= 60% of its words)."""
        query_words = _words(query)
        if not query_words:
            return 0
        with self._lock:
            keep = [e for e in self._entries if len(query_words & _words(e["text"])) / len(query_words) < 0.6]
            removed = len(self._entries) - len(keep)
            if removed:
                self._entries = keep
                self.save()
        return removed

    def remove_at(self, index: int) -> bool:
        with self._lock:
            if 0 <= index < len(self._entries):
                del self._entries[index]
                self.save()
                return True
        return False

    def clear(self) -> None:
        with self._lock:
            self._entries = []
            self.save()

    # ------------------------------------------------------------------ #
    #  Persistence                                                         #
    # ------------------------------------------------------------------ #

    def save(self) -> None:
        """Atomic write; failures are logged, never raised (a chat turn must not die on this)."""
        if not self.path:
            return
        with self._lock:
            payload = {"started_at": self.started_at, "entries": self._entries}
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_name(self.path.name + ".tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
            os.replace(tmp, self.path)
        except OSError as exc:
            logger.warning("[notepad] Could not save %s: %s", self.path, exc)

    def load(self) -> list[dict[str, Any]]:
        """Read entries left by a previous session (crash/unclean exit). Does not adopt them."""
        if not self.path or not self.path.is_file():
            return []
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            entries = data.get("entries", []) if isinstance(data, dict) else []
            started = data.get("started_at", "") if isinstance(data, dict) else ""
        except (OSError, ValueError):
            logger.warning("[notepad] Unreadable notepad file ignored: %s", self.path)
            return []
        self._recovered_started_at = str(started)
        return [e for e in entries if isinstance(e, dict) and e.get("text")]

    _recovered_started_at: str = ""
