"""Conversation memory for Nova: orchestrates the four memory layers.

    working     rolling window of recent messages (+ gist of what scrolled out)
    notepad     notes about THIS session, updated by a small model after each
                substantial user message, persisted on every change
    long-term   structured notes in SQLite (store.py), promoted from the notepad at session end
    episodes    one short summary per past session ("last time we talked about ...")

Everything that calls a model runs in ONE background worker thread, never on the
chat path. Reading (``retrieve_context``) is deterministic and has no LLM call.
"""

from __future__ import annotations

import logging
import re
import threading
from collections import deque
from collections.abc import Iterable
from datetime import datetime
from pathlib import Path
from typing import Any

from . import extractor
from .commands import MemoryCommand, parse_command
from .notepad import Notepad
from .store import MemoryStore, _clean, _now_iso, _word_count, is_valid_note

logger = logging.getLogger(__name__)

_CLOSE_TIMEOUT_S = 30.0  # never let a stalled LLM call block shutdown forever
_MAX_RETRY_MESSAGES = 10  # user messages kept for retry after a failed notepad update
_MAX_PENDING_USER_MSGS = 40  # cap for retried legacy extraction batches
_MIN_NOTE_WORDS = 4  # shorter user messages are small talk
_EXTRACTION_TEMPERATURE = 0.2
# Short but meaningful: "I like green", "I'm vegan", "my name is Colin" (2-3 words).
_SELF_STATEMENT_RE = re.compile(r"\b(i|i'm|im|i've|i'd|my|we|our)\b", re.I)
# Words that only point back at an earlier topic ("and her?", "what about that?").
_REFERENCE_WORDS = frozenset(
    {
        "her",
        "him",
        "them",
        "his",
        "hers",
        "their",
        "its",
        "that",
        "this",
        "these",
        "those",
        "there",
        "one",
        "ones",
        "same",
        "again",
        "more",
    }
)


def _is_note_worthy(text: str) -> bool:
    """Long enough to be more than small talk, or a short statement about the user himself."""
    count = _word_count(text)
    return count >= _MIN_NOTE_WORDS or (count >= 2 and bool(_SELF_STATEMENT_RE.search(text)))


class RollingWindow:
    def __init__(self, max_messages: int = 16, evict_messages: int = 6):
        if evict_messages <= 0 or evict_messages % 2:
            raise ValueError("evict_messages must be a positive even number")
        if evict_messages > max_messages:
            raise ValueError("evict_messages must not exceed max_messages")
        self.max_messages = max_messages
        self.evict_messages = evict_messages

    def split(self, history: list[dict[str, str]]) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
        cut = self.evict_messages
        while cut < len(history) and history[cut].get("role") != "user":
            cut += 1
        return list(history[:cut]), list(history[cut:])


class MemorySession:
    """Owns current history, session gist, notepad and the long-term memory store."""

    def __init__(
        self,
        store_path: Path,
        ai_client: Any | None = None,
        lorebook_path: Path | None = None,
        core_card_path: Path | None = None,
        max_messages: int = 16,
        evict_messages: int = 6,
        extract_every_turns: int = 8,
        semantic_enabled: bool = False,
        semantic_model_name: str = "sentence-transformers/all-MiniLM-L6-v2",
        note_limit: int = 300,
        note_retrieval_limit: int = 3,
        note_min_score: float = 0.45,
        semantic_min_score: float = 0.58,
        utility_model: str = "",
        notepad_enabled: bool = True,
        notepad_path: Path | None = None,
        notepad_max_lines: int = 15,
        prompt_budget_chars: int = 1400,
        episodes_enabled: bool = True,
    ):
        self.utility_model = utility_model
        self.store = MemoryStore(
            db_path=Path(store_path),
            core_card_path=Path(core_card_path) if core_card_path else None,
            semantic_enabled=semantic_enabled,
            semantic_model_name=semantic_model_name,
            note_limit=note_limit,
            retrieval_limit=note_retrieval_limit,
            min_score=note_min_score,
            semantic_min_score=semantic_min_score,
        )
        self.lorebook_path = Path(lorebook_path) if lorebook_path else None
        self.ai_client = ai_client
        self.window = RollingWindow(max_messages, evict_messages)
        self.extract_every_turns = max(1, int(extract_every_turns))
        self.prompt_budget_chars = max(300, int(prompt_budget_chars))
        self.episodes_enabled = bool(episodes_enabled)
        self.notepad_enabled = bool(notepad_enabled)
        self.notepad = Notepad(
            notepad_path or Path(store_path).with_name("session_notepad.json"),
            max_lines=notepad_max_lines,
        )

        self.history: list[dict[str, str]] = []
        self.gist = ""
        self._gist_is_previous = False
        self._in_session_gist = False  # True once compaction wrote a gist of THIS session
        self._previous: list[dict[str, str]] = []
        self._pending_user_messages: list[str] = []  # legacy batch extraction (notepad disabled)
        self._pending_note_messages: list[str] = []  # notepad updates waiting for the worker
        self._retry_note_messages: list[str] = []  # failed notepad updates, retried with the next one
        self._pending_evicted: list[dict[str, str]] = []
        self._pending_store = False
        self._open_loop_sent = False
        self._recent_user_messages: deque[str] = deque(maxlen=12)
        self._substantive_turns = 0
        self._session_started = _now_iso()
        self._closed = False
        self._lock = threading.RLock()
        self._background_thread: threading.Thread | None = None
        self.last_retrieval: dict[str, Any] = {}

        self.notepad.started_at = self._session_started
        self._last_episode = self.store.last_episode() if self.episodes_enabled else None
        self._recover_interrupted_session()

    # ------------------------------------------------------------------ #
    #  Startup                                                             #
    # ------------------------------------------------------------------ #

    def _recover_interrupted_session(self) -> None:
        """A notepad file left over means the last session ended without close() (crash/kill).

        Its notes are promoted now and an episode is written from them (no LLM call at startup).
        """
        entries = self.notepad.load()
        started = self.notepad._recovered_started_at or self._session_started
        if entries:
            ops = [{"op": "add", "source": "notepad", **e} for e in entries]
            try:
                result = self.store.ingest_operations(ops)
                if self.episodes_enabled:
                    summary = "Interrupted session. Notes: " + "; ".join(e["text"] for e in entries)
                    self.store.add_episode(summary[:600], started)
                    self._last_episode = self.store.last_episode()
                logger.info(
                    "[memory] Recovered %d notepad note(s) from an interrupted session: %s",
                    len(entries),
                    result,
                )
            except Exception as exc:
                logger.warning("[memory] Could not recover notepad: %s", exc, exc_info=True)
                return
        if self.notepad.path and self.notepad.path.is_file():
            self.notepad.clear()

    def seed(self, history: Iterable[dict[str, str]]) -> None:
        """Load persisted messages from a PREVIOUS run.

        They are NOT put into the live window (the model would take them for
        the current conversation). They only feed a cheap, labelled gist and
        are kept so the history file does not lose them on the next save.
        """
        cleaned = []
        for message in history:
            if message.get("role") in ("user", "assistant"):
                cleaned.append(
                    {
                        "role": message["role"],
                        "content": _clean(message.get("content", "")),
                    }
                )
        with self._lock:
            self._previous = cleaned[-self.window.max_messages :]
            self.history = []
        # No LLM call at startup: keep the last few turns as a plain gist.
        # Only what the USER said last time, and only substantial lines.
        # Nova's own old replies are left out on purpose: the model copies
        # them verbatim ("I've been good, thanks for asking ...").
        topics = [
            _clean(m["content"])[:140].rsplit(" ", 1)[0]
            if len(_clean(m["content"])) > 140
            else _clean(m["content"])
            for m in cleaned
            if m["role"] == "user" and _is_note_worthy(_clean(m["content"]))
        ][-3:]
        self.gist = "\n".join(f"- {t}" for t in topics)
        self._gist_is_previous = bool(self.gist)

    # ------------------------------------------------------------------ #
    #  Reading (chat path: no LLM, no blocking work)                       #
    # ------------------------------------------------------------------ #

    def retrieve_context(self, query: str) -> tuple[str, list[dict[str, str]]]:
        notice = self._handle_command(parse_command(query))
        with self._lock:
            history = list(self.history)
            gist = self.gist
            gist_is_previous = self._gist_is_previous
            in_session_gist = self._in_session_gist
            # Offer pending open loops once, at the start of a session. A gist that only
            # carries over the PREVIOUS run does not count as "conversation already started"
            # (otherwise open loops would never surface after a restart).
            session_untouched = not history and (not gist or gist_is_previous)
            include_open_loop = not self._open_loop_sent and session_untouched
            self._open_loop_sent = self._open_loop_sent or include_open_loop
            previous_user = self._recent_user_messages[-1] if self._recent_user_messages else ""

        search_query = query
        if previous_user and not (extractor._words(query) - _REFERENCE_WORDS):
            search_query = previous_user  # "and her?" has no content words: it refers to the last topic

        payload = self.store.retrieve(
            search_query,
            include_open_loop=include_open_loop,
            include_lore=True,
            lorebook_path=self.lorebook_path,
        )

        previous_label = self._previous_session_text(gist, gist_is_previous) if not in_session_gist else ""
        sections: list[tuple[str | None, list[str], bool]] = []  # (header, lines, plain_text)
        if notice:
            sections.append(("Memory update", [notice], True))
        if payload["core_card"]:
            sections.append(("Core card", [payload["core_card"]], True))
        if payload["open_loops"]:
            sections.append(("Open loop", payload["open_loops"], False))
        if self.notepad_enabled and len(self.notepad):
            sections.append(("Notes from this conversation so far", self.notepad.lines(), False))
        if payload["notes"]:
            sections.append(("Relevant notes", payload["notes"], False))
        if in_session_gist and gist:
            sections.append(("Earlier in this session", [gist], True))
        elif previous_label:
            sections.append((None, [previous_label], True))
        if payload["lore"]:
            sections.append(("Relevant character lore", payload["lore"], False))

        context = self._assemble(sections, self.prompt_budget_chars)
        self.last_retrieval = {
            "at": _now_iso(),
            "query": search_query,
            "notes": payload["notes"],
            "open_loops": payload["open_loops"],
            "lore": payload["lore"],
            "notepad": self.notepad.lines() if self.notepad_enabled else [],
            "context_chars": len(context),
        }
        return context, history

    def _previous_session_text(self, gist: str, gist_is_previous: bool) -> str:
        """Label for what happened in the PREVIOUS session: last episode summary, else seed gist."""
        episode = self._last_episode
        if episode:
            day = str(episode.get("ended_at", ""))[:10]
            return (
                f"[earlier session] Last time we talked ({day}). This was NOT this conversation; "
                f"do not repeat or quote it: {episode['summary']}"
            )
        if gist and gist_is_previous:
            return (
                "[earlier session] What the user said last time (NOT this conversation; do not repeat or quote it):\n"
                + gist
            )
        return ""

    @staticmethod
    def _assemble(sections: list[tuple[str | None, list[str], bool]], budget: int) -> str:
        """Join sections in priority order within a character budget (~4 chars per token).

        Whole lines are dropped from the END of a section; a section that cannot fit even one
        line is skipped. The first section is always kept (trimmed by words if necessary).
        """
        parts: list[str] = []
        used = 0
        for position, (header, lines, plain) in enumerate(sections):
            prefix = f"{header}:\n" if header else ""
            kept: list[str] = []
            cost = len(prefix)
            for line in lines:
                rendered = line if plain else f"- {line}"
                extra = len(rendered) + (1 if kept else 0)
                if used + cost + extra > budget and (kept or position > 0):
                    break
                kept.append(rendered)
                cost += extra
            if not kept:
                continue
            text = prefix + "\n".join(kept)
            if position == 0 and used + len(text) > budget:
                text = text[:budget].rsplit(" ", 1)[0]
            parts.append(text)
            used += len(text) + 2
        return "\n\n".join(parts)

    # ------------------------------------------------------------------ #
    #  Explicit commands ("remember that ...", "forget ...")               #
    # ------------------------------------------------------------------ #

    def _handle_command(self, command: MemoryCommand | None) -> str:
        """Execute a remember/forget command now; returns a one-line hint for the model's prompt."""
        if command is None:
            return ""
        try:
            if command.kind == "remember":
                text = command.text
                if not is_valid_note(text) or _word_count(text) > 30:
                    return ""
                op = extractor.normalize_operation({"op": "add", "kind": "fact", "text": text})
                op.update(importance=3, source="user")
                self.store.ingest_operations([op])
                if self.notepad_enabled:
                    self.notepad.apply([op], [text])
                return f'The user just asked you to remember: "{text}". It is saved. Confirm briefly in your own words.'
            removed = self.store.forget(command.text)
            removed_pad = self.notepad.remove_matching(command.text)
            if removed or removed_pad:
                return "The user asked you to forget something. It has been deleted. Confirm briefly."
            return (
                "The user asked you to forget something, but you had nothing saved about it. Say so briefly."
            )
        except Exception as exc:  # a memory command must never break the chat turn
            logger.warning("[memory] Command %s failed: %s", command.kind, exc, exc_info=True)
            return ""

    # ------------------------------------------------------------------ #
    #  Writing                                                             #
    # ------------------------------------------------------------------ #

    def record(self, user_text: str, assistant_text: str) -> None:
        user = {"role": "user", "content": _clean(user_text)}
        assistant = {"role": "assistant", "content": _clean(assistant_text)}
        start_worker = False
        with self._lock:
            self.history.extend([user, assistant])
            content = user["content"]
            substantive = _is_note_worthy(content) and parse_command(content) is None
            if substantive:
                self._substantive_turns += 1
                self._recent_user_messages.append(content)
                if self.notepad_enabled:
                    self._pending_note_messages.append(content)
                    start_worker = True
                else:
                    self._pending_user_messages.append(content)
                    if len(self._pending_user_messages) >= self.extract_every_turns:
                        self._pending_store = True
                        start_worker = True
            if len(self.history) > self.window.max_messages:
                evicted, kept = self.window.split(self.history)
                self.history = kept
                self._pending_evicted.extend(evicted)
                start_worker = True
        if start_worker:
            self._ensure_background_worker()

    def record_assistant(self, assistant_text: str) -> None:
        """Add a reply that no user message preceded. Nothing is extracted into memory."""
        start_worker = False
        with self._lock:
            self.history.append({"role": "assistant", "content": _clean(assistant_text)})
            if len(self.history) > self.window.max_messages:
                evicted, kept = self.window.split(self.history)
                self.history = kept
                self._pending_evicted.extend(evicted)
                start_worker = True
        if start_worker:
            self._ensure_background_worker()

    def history_snapshot(self) -> list[dict[str, str]]:
        with self._lock:
            return list(self.history)

    def persistable_history(self) -> list[dict[str, str]]:
        """Previous-run tail + current window, for the history file only."""
        with self._lock:
            return (self._previous + self.history)[-self.window.max_messages :]

    # ------------------------------------------------------------------ #
    #  Background worker (the only place that calls a model)               #
    # ------------------------------------------------------------------ #

    def _ensure_background_worker(self) -> None:
        with self._lock:
            if self._background_thread and self._background_thread.is_alive():
                return
            self._background_thread = threading.Thread(target=self._run_background_work, daemon=True)
            self._background_thread.start()

    def _run_background_work(self) -> None:
        while True:
            with self._lock:
                evicted = list(self._pending_evicted)
                note_messages = list(self._pending_note_messages)
                batch = list(self._pending_user_messages) if self._pending_store else []
                if not evicted and not note_messages and not batch:
                    # Decided under the SAME lock hold that resets the thread: no lost wake-ups.
                    self._background_thread = None
                    return
                self._pending_evicted.clear()
                self._pending_note_messages.clear()
                if batch:
                    self._pending_user_messages.clear()
                    self._pending_store = False
                note_messages = self._retry_note_messages + note_messages if note_messages else []
                if note_messages:
                    self._retry_note_messages = []
            if evicted:
                try:
                    self._compact(evicted)
                except Exception as exc:
                    logger.warning("[session] Background compaction failed: %s", exc, exc_info=True)
            if note_messages:
                self._update_notepad(note_messages)
            if batch:
                self._ingest_batch(batch)

    def _update_notepad(self, messages: list[str]) -> None:
        try:
            operations = self._extract_operations(messages, self.notepad.lines())
            counts = self.notepad.apply(operations, messages)
            logger.log(
                logging.INFO if operations else logging.DEBUG,
                "[notepad] ops=%d result=%s",
                len(operations),
                counts,
            )
        except Exception as exc:
            logger.warning(
                "[notepad] Update failed, will retry with the next message: %s", exc, exc_info=True
            )
            with self._lock:
                self._retry_note_messages = (messages + self._retry_note_messages)[-_MAX_RETRY_MESSAGES:]

    def _ingest_batch(self, messages: list[str]) -> None:
        """Legacy path (notepad disabled): extract straight into the long-term store."""
        try:
            operations = self._extract_operations(messages)
            result = self.store.ingest_operations(operations)
            logger.info("[memory] extraction ops=%d result=%s", len(operations), result)
        except Exception as exc:
            logger.warning("[session] Background memory write failed, will retry: %s", exc, exc_info=True)
            with self._lock:  # keep the batch for the next trigger instead of losing it
                self._pending_user_messages = (messages + self._pending_user_messages)[
                    -_MAX_PENDING_USER_MSGS:
                ]

    def _compact(self, evicted: list[dict[str, str]]) -> None:
        with self._lock:
            # A carried-over gist describes the PREVIOUS session; never fold it into this one.
            old_gist = "" if self._gist_is_previous else self.gist
        try:
            new_gist = self._summarize(evicted, old_gist)
        except Exception as exc:
            logger.warning("[session] Compaction failed, using fallback: %s", exc, exc_info=True)
            new_gist = self._fallback_gist(evicted, old_gist)
        with self._lock:
            self.gist = _clean(new_gist)[:1600]
            self._gist_is_previous = False
            self._in_session_gist = True

    def _summarize(self, evicted: list[dict[str, str]], old_gist: str) -> str:
        if not self.ai_client:
            return self._fallback_gist(evicted, old_gist)
        transcript = "\n".join(f"{message['role']}: {message['content']}" for message in evicted)
        prompt = (
            "Rewrite the ongoing conversation summary. Keep only durable facts, "
            "decisions, active topics, and meaningful emotional context. Drop "
            "greetings and filler. Return only a terse plain-text summary.\n\n"
            f"Existing summary:\n{old_gist or '(none)'}\n\n"
            f"Older turns:\n{transcript}"
        )
        response = self.ai_client.get_response(
            [
                {"role": "system", "content": "You maintain a concise conversation summary."},
                {"role": "user", "content": prompt},
            ],
            max_tokens=180,
            **self._utility_kwargs(),
        )
        return response.choices[0].message.content or old_gist

    def _utility_kwargs(self) -> dict[str, Any]:
        kwargs: dict[str, Any] = {"stop": ["\nUser:", "\nAssistant:", "\nNova:"]}
        if self.utility_model:
            kwargs["model"] = self.utility_model
        return kwargs

    @staticmethod
    def _is_grounded(text: str, user_messages: list[str]) -> bool:
        """A note may only contain words the user actually said (>= 60%)."""
        return extractor.is_grounded(text, user_messages)

    @staticmethod
    def _fallback_gist(evicted: list[dict[str, str]], old_gist: str) -> str:
        lines = [f"{m['role']}: {m['content']}" for m in evicted if m.get("content")]
        return _clean(" ".join(([old_gist] if old_gist else []) + lines))[-1600:]

    def _extract_operations(
        self,
        user_messages: list[str],
        notepad_lines: list[str] | None = None,
        now: datetime | None = None,
    ) -> list[dict[str, Any]]:
        """Ask the (small) model for note ops. Raises on transport errors so the caller can retry."""
        user_messages = [m for m in user_messages if _is_note_worthy(m)]
        if not user_messages or not self.ai_client:
            return []
        prompt = extractor.build_prompt(user_messages, notepad_lines or [], now)
        response = self.ai_client.get_response(
            [
                {"role": "system", "content": "You extract lightweight user memory updates as JSON."},
                {"role": "user", "content": prompt},
            ],
            max_tokens=240,
            temperature=_EXTRACTION_TEMPERATURE,
            format=extractor.OPS_SCHEMA,
            **self._utility_kwargs(),
        )
        raw = response.choices[0].message.content or ""
        kept, dropped = extractor.prepare_operations(raw, user_messages, now)
        if dropped:
            logger.info("[memory] dropped %d ungrounded note(s)", dropped)
        return kept

    # ------------------------------------------------------------------ #
    #  Session end                                                         #
    # ------------------------------------------------------------------ #

    def close(self, timeout: float = _CLOSE_TIMEOUT_S) -> dict[str, int]:
        """Flush background work, promote the notepad, write the session episode.

        Waits at most ``timeout`` seconds for the model; whatever is not done by then is
        skipped (the notepad file survives and is recovered at the next start).
        """
        with self._lock:
            if self._closed:
                return self.store.stats()
            self._closed = True
            if self._pending_user_messages:
                self._pending_store = True
            has_work = self._pending_store or bool(self._pending_evicted) or bool(self._pending_note_messages)
        if has_work:
            self._ensure_background_worker()
        with self._lock:
            thread = self._background_thread
        if thread and thread.is_alive():
            thread.join(timeout)
            if thread.is_alive():
                logger.warning(
                    "[session] Background memory work still running after %.0fs; closing anyway.", timeout
                )
        try:
            self._finalize_session(timeout)
        except Exception as exc:
            logger.warning("[session] Finalizing the session failed: %s", exc, exc_info=True)
        return self.store.stats()

    def _finalize_session(self, timeout: float) -> None:
        notes = self.notepad.to_operations()
        if notes:
            result = self.store.ingest_operations(notes)
            logger.info("[memory] promoted %d notepad note(s): %s", len(notes), result)
        if self.episodes_enabled and (self._substantive_turns >= 2 or notes):
            summary = self._summarize_session(timeout) or self._fallback_episode()
            if summary:
                self.store.add_episode(summary, self._session_started, turns=self._substantive_turns)
        self.notepad.clear()
        self.store.maintain()

    def _fallback_episode(self) -> str:
        lines = self.notepad.lines()
        if lines:
            return "Notes: " + "; ".join(lines)
        with self._lock:
            return _clean(self.gist)[:400] if self._in_session_gist else ""

    def _summarize_session(self, timeout: float) -> str:
        """One short LLM call for the episode summary; '' on any failure or timeout."""
        if not self.ai_client:
            return ""
        with self._lock:
            messages = list(self._recent_user_messages)
            gist = self.gist if self._in_session_gist else ""
        notes = self.notepad.lines()
        if not messages and not notes:
            return ""
        prompt = (
            "Summarize this chat session in 1-3 short English sentences: the topics, anything "
            "decided or planned, and the user's mood. Plain text only, no lists.\n\n"
            f"Earlier summary:\n{gist or '(none)'}\n\n"
            f"Notes:\n{chr(10).join('- ' + n for n in notes) or '(none)'}\n\n"
            "What the user said:\n" + "\n".join(f"- {m}" for m in messages)
        )
        result: list[str] = []

        def call() -> None:
            try:
                response = self.ai_client.get_response(
                    [
                        {"role": "system", "content": "You write very short session summaries."},
                        {"role": "user", "content": prompt},
                    ],
                    max_tokens=120,
                    temperature=_EXTRACTION_TEMPERATURE,
                    **self._utility_kwargs(),
                )
                result.append(response.choices[0].message.content or "")
            except Exception as exc:
                logger.warning("[session] Episode summary failed: %s", exc, exc_info=True)

        worker = threading.Thread(target=call, daemon=True)
        worker.start()
        worker.join(timeout)
        return _clean(result[0])[:600] if result else ""

    # ------------------------------------------------------------------ #
    #  Introspection (status endpoint, inspector UI)                       #
    # ------------------------------------------------------------------ #

    def get_embedder(self) -> Any | None:
        """Sentence embedder shared with the animation matcher (None if semantic memory is off)."""
        return self.store.get_embedder()

    def stats(self) -> dict[str, int]:
        with self._lock:
            stats = {
                "window_messages": len(self.history),
                "gist_chars": len(self.gist),
                "notepad_lines": len(self.notepad),
            }
        stats.update(self.store.stats())
        return stats

    def inspect(self) -> dict[str, Any]:
        """Everything the memory inspector shows."""
        return {
            "stats": self.stats(),
            "core_card": self.store.read_core_card(),
            "notes": self.store.list_notes(),
            "notepad": self.notepad.entries(),
            "episodes": self.store.list_episodes(),
            "last_retrieval": dict(self.last_retrieval),
        }
