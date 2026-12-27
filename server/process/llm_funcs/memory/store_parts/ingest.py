"""Writing extracted notes: merge, supersede, prune."""

from __future__ import annotations

import logging
import sqlite3
from typing import Any

from .. import dates
from . import LOGGER_NAME
from .common import _GENERIC_SUBJECTS, _VALID_KINDS, _clean, _now_iso, _word_count, _words, is_valid_note

logger = logging.getLogger(LOGGER_NAME)


class IngestMixin:
    """Writing extracted notes: merge, supersede, prune. Part of MemoryStore."""

    def ingest_operations(self, operations: Any) -> dict[str, int]:
        if not isinstance(operations, list):
            return {"added": 0, "updated": 0, "closed": 0, "skipped": 0}
        added = updated = closed = skipped = 0
        new_ids: list[int] = []
        with self._connect() as conn:
            for op in operations:
                result, inserted_id = self._apply_operation(conn, op)
                added += result.get("added", 0)
                updated += result.get("updated", 0)
                closed += result.get("closed", 0)
                skipped += result.get("skipped", 0)
                if inserted_id:
                    new_ids.append(inserted_id)
            if added or updated or closed:
                self._prune_notes(conn)
        # Embedding runs a model: do it AFTER the write transaction is committed,
        # otherwise the DB stays write-locked and the chat thread's own writes
        # (usage counters) hit "database is locked".
        if new_ids and self.semantic_enabled:
            try:
                with self._connect() as conn:
                    self._compute_embeddings(conn, new_ids)
            except sqlite3.Error as exc:
                logger.warning("[memory] Could not store embeddings: %s", exc)
        if added or updated or closed:
            self.rebuild_core_card()
        return {"added": added, "updated": updated, "closed": closed, "skipped": skipped}

    def _apply_operation(
        self,
        conn: sqlite3.Connection,
        op: Any,
    ) -> tuple[dict[str, int], int | None]:
        """Apply one add/update/close op. Returns (counters, id_needing_embedding)."""
        if not isinstance(op, dict):
            return {"skipped": 1}, None
        action = str(op.get("op", "")).lower().strip()
        kind = str(op.get("kind", "")).lower().strip()
        text = _clean(op.get("text", ""))
        target = _clean(op.get("target", "")) or text
        fields = self._op_fields(op)
        is_open_loop = bool(op.get("open_loop")) or (
            bool(fields["due_at"]) and dates.is_upcoming(fields["due_at"])
        )
        if action not in {"add", "update", "close"} or kind not in _VALID_KINDS:
            return {"skipped": 1}, None
        max_words = 30 if fields["source"] in ("user", "manual") else 20
        if action != "close" and (not text or _word_count(text) > max_words or not is_valid_note(text)):
            return {"skipped": 1}, None
        if not target:
            return {"skipped": 1}, None

        key_id = self._find_key_id(conn, fields["subject"], fields["attr"])
        duplicate_id = self._find_duplicate_id(conn, text, kind, is_open_loop) if text else None

        if action == "close":
            close_id = key_id or self._find_duplicate_id(conn, target, kind, is_open_loop)
            if close_id:
                self._deactivate(conn, close_id)
                return {"closed": 1}, None
            return {"skipped": 1}, None

        if key_id:
            # Same subject+attribute: this is new information about the same thing.
            old = conn.execute("SELECT text FROM notes WHERE id = ?", (key_id,)).fetchone()
            if old and _clean(old["text"]).lower() == text.lower():
                self._touch_note(conn, key_id)
                return ({"updated": 1} if action == "update" else {"skipped": 1}), None
            return {"updated": 1}, self._supersede(conn, key_id, kind, text, is_open_loop, fields)

        if action == "add":
            if duplicate_id:
                self._touch_note(conn, duplicate_id)
                return {"skipped": 1}, None
            return {"added": 1}, self._insert_note(conn, kind, text, is_open_loop, **fields)

        # update without a key: fall back to fuzzy matching on the old text
        prior_id = self._find_duplicate_id(conn, target, kind, is_open_loop)
        if duplicate_id and duplicate_id == prior_id:
            # Fuzzy match says "same note": the update may still change wording
            # ("plays guitar" -> "plays drums"), so rewrite it instead of just touching it.
            if self._rewrite_note(conn, duplicate_id, text):
                return {"updated": 1}, duplicate_id
            self._touch_note(conn, duplicate_id)
            return {"updated": 1}, None
        if prior_id:
            self._deactivate(conn, prior_id)
        if duplicate_id:
            self._touch_note(conn, duplicate_id)
            return {"updated": 1}, None
        return {"updated": 1}, self._insert_note(conn, kind, text, is_open_loop, **fields)

    @staticmethod
    def _op_fields(op: dict[str, Any]) -> dict[str, Any]:
        """Optional structured fields of an op, cleaned."""
        subject = _clean(op.get("subject", "")).lower()[:40]
        attr = _clean(op.get("attr", "")).lower()[:40]
        if subject in _GENERIC_SUBJECTS:  # "user"/"he" would make unrelated notes replace each other
            subject = ""
        try:
            importance = max(1, min(3, int(op.get("importance") or 1)))
        except (TypeError, ValueError):
            importance = 1
        return {
            "subject": subject or None,
            "attr": attr or None,
            "due_at": dates.resolve_when(op.get("due") or op.get("when")),
            "importance": importance,
            "source": (_clean(op.get("source", "")) or "llm")[:20],
        }

    @staticmethod
    def _find_key_id(conn: sqlite3.Connection, subject: str | None, attr: str | None) -> int | None:
        if not subject or not attr:
            return None
        row = conn.execute(
            """
            SELECT id FROM notes
            WHERE active = 1 AND subject = ? AND attr = ?
            ORDER BY updated_at DESC LIMIT 1
            """,
            (subject, attr),
        ).fetchone()
        return int(row["id"]) if row else None

    def _supersede(
        self,
        conn: sqlite3.Connection,
        old_id: int,
        kind: str,
        text: str,
        is_open_loop: bool,
        fields: dict[str, Any],
    ) -> int:
        """Replace a note by a new one, keeping the old row (inactive) as history."""
        old = conn.execute("SELECT uses, importance FROM notes WHERE id = ?", (old_id,)).fetchone()
        merged = dict(fields)
        if old:
            merged["importance"] = max(int(old["importance"] or 1), fields["importance"])
        new_id = self._insert_note(
            conn, kind, text, is_open_loop, uses=int(old["uses"]) if old else 0, **merged
        )
        self._deactivate(conn, old_id)
        conn.execute("UPDATE notes SET superseded_by = ? WHERE id = ?", (new_id, old_id))
        return new_id

    def _insert_note(
        self,
        conn: sqlite3.Connection,
        kind: str,
        text: str,
        is_open_loop: bool,
        *,
        subject: str | None = None,
        attr: str | None = None,
        due_at: str | None = None,
        importance: int = 1,
        source: str = "llm",
        uses: int = 0,
    ) -> int:
        now = _now_iso()
        cursor = conn.execute(
            """
            INSERT INTO notes(kind, text, active, is_open_loop, uses, created_at, updated_at,
                              subject, attr, due_at, importance, source)
            VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (kind, text, 1 if is_open_loop else 0, uses, now, now, subject, attr, due_at, importance, source),
        )
        note_id = int(cursor.lastrowid)
        self._fts_add(conn, note_id, text, kind)
        return note_id

    def _find_duplicate_id(
        self,
        conn: sqlite3.Connection,
        text: str,
        kind: str,
        is_open_loop: bool,
    ) -> int | None:
        cleaned = _clean(text)
        if not cleaned:
            return None
        exact = conn.execute(
            """
            SELECT id
            FROM notes
            WHERE active = 1
              AND kind = ?
              AND is_open_loop = ?
              AND lower(text) = lower(?)
            LIMIT 1
            """,
            (kind, 1 if is_open_loop else 0, cleaned),
        ).fetchone()
        if exact:
            return int(exact["id"])
        terms = self._match_terms(cleaned)
        if not terms:
            return None
        candidates = self._fts_candidates(terms, limit=5, is_open_loop=is_open_loop, conn=conn)
        target_words = _words(cleaned)
        for row in candidates:
            if row["kind"] != kind:
                continue
            overlap = len(target_words & _words(row["text"]))
            union = len(target_words | _words(row["text"])) or 1
            if overlap / union >= 0.6:
                return int(row["id"])
        return None

    def _rewrite_note(self, conn: sqlite3.Connection, note_id: int, text: str) -> bool:
        """Replace the text of an existing note in place. False if it is already identical."""
        row = conn.execute("SELECT kind, text FROM notes WHERE id = ?", (note_id,)).fetchone()
        if row is None or _clean(row["text"]) == _clean(text):
            return False
        conn.execute(
            "UPDATE notes SET text = ?, updated_at = ?, embedding_json = NULL WHERE id = ?",
            (text, _now_iso(), note_id),
        )
        self._fts_remove(conn, note_id)
        self._fts_add(conn, note_id, text, row["kind"])
        return True

    def _deactivate(self, conn: sqlite3.Connection, note_id: int) -> None:
        conn.execute(
            "UPDATE notes SET active = 0, updated_at = ? WHERE id = ?",
            (_now_iso(), note_id),
        )
        self._fts_remove(conn, note_id)

    def _touch_note(self, conn: sqlite3.Connection, note_id: int) -> None:
        conn.execute(
            "UPDATE notes SET updated_at = ? WHERE id = ?",
            (_now_iso(), note_id),
        )

    def _prune_notes(self, conn: sqlite3.Connection) -> None:
        rows = conn.execute(
            """
            SELECT id, uses, updated_at
            FROM notes
            WHERE active = 1
            ORDER BY importance ASC, uses ASC, updated_at ASC
            """
        ).fetchall()
        overflow = max(0, len(rows) - self.note_limit)
        if overflow <= 0:
            return
        for row in rows[:overflow]:
            self._deactivate(conn, int(row["id"]))
