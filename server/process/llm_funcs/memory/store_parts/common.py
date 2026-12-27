"""Constants and text helpers of the memory store."""

from __future__ import annotations

import re
from datetime import datetime, timezone

_WORD_RE = re.compile(r"[^\W_]+(?:'[^\W_]+)*", re.UNICODE)


_STOP_WORDS = {
    "a",
    "an",
    "and",
    "are",
    "about",
    "at",
    "be",
    "but",
    "for",
    "from",
    "has",
    "have",
    "hello",
    "how",
    "i",
    "in",
    "is",
    "it",
    "me",
    "my",
    "of",
    "on",
    "or",
    "that",
    "the",
    "this",
    "to",
    "was",
    "we",
    "what",
    "when",
    "where",
    "who",
    "why",
    "with",
    "you",
    "your",
}


_VALID_KINDS = {"fact", "thread", "person", "moment"}


VALID_KINDS_SET = _VALID_KINDS


_BUSY_TIMEOUT_S = 10.0


_SCHEMA_VERSION = 3


_MAX_EPISODES = 200


_GENERIC_SUBJECTS = {"user", "i", "me", "he", "she", "they", "it", "we", "you"}


# Columns added after v2; applied by _migrate_columns() to old databases.
_V3_COLUMNS = {
    "subject": "TEXT",
    "attr": "TEXT",
    "due_at": "TEXT",
    "importance": "INTEGER NOT NULL DEFAULT 1",
    "source": "TEXT",
    "superseded_by": "INTEGER",
}


_AUTO_MARKER = "# --- AUTO ---"


_DEFAULT_CORE_CARD = (
    "# Nova Core Card\n"
    "# Edit the lines below in English. They are always included.\n"
    "# Keep this short.\n"
    "Relationship tone: warm, familiar, and supportive.\n"
    "Important people:\n"
    "Ongoing topics:\n"
    f"{_AUTO_MARKER}\n"
)


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _words(text: str) -> set[str]:
    return {
        word.lower()
        for word in _WORD_RE.findall(text or "")
        if word.lower() not in _STOP_WORDS and len(word) > 2
    }


def _word_count(text: str) -> int:
    return len(_WORD_RE.findall(text or ""))


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _trim_words(text: str, limit: int) -> str:
    words = re.findall(r"\S+", text or "")
    if len(words) <= limit:
        return _clean(text)
    return _clean(" ".join(words[:limit]))


_FIRST_PERSON_RE = re.compile(r"^(i|i'm|i've|i'll|im|my|we|me|you|your)\b", re.IGNORECASE)


_META_RE = re.compile(
    r"\b(assistant|language model|knowledge cutoff|conversational ai|chatbot|"
    r"artificial intelligence)\b",
    re.IGNORECASE,
)


def is_valid_note(text: str) -> bool:
    """Notes must be third-person facts about the user (not 'I am good')."""
    cleaned = _clean(text)
    if _word_count(cleaned) < 3:  # "User likes green" is a valid note
        return False
    if _META_RE.search(cleaned):  # model talking about itself, not the user
        return False
    return not _FIRST_PERSON_RE.match(cleaned)
