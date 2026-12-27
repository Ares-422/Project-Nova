"""Statistics, maintenance, the inspector and episodes."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

from .. import dates
from . import LOGGER_NAME
from .common import _MAX_EPISODES, _clean, _now_iso, _word_count, _words, is_valid_note

logger = logging.getLogger(LOGGER_NAME)


class ManagementMixin:
    """Statistics, maintenance, the inspector and episodes. Part of MemoryStore."""

    def stats(self) -> dict[str, int]:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT
                    SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END) AS active_notes,
                    SUM(CASE WHEN active = 1 AND is_open_loop = 1 THEN 1 ELSE 0 END) AS open_loops
                FROM notes
                """
            ).fetchone()
            episodes = conn.execute("SELECT COUNT(*) FROM episodes").fetchone()[0]
        return {
            "active_notes": int(row["active_notes"] or 0),
            "open_loops": int(row["open_loops"] or 0),
            "episodes": int(episodes),
        }

    def maintain(self, now: datetime | None = None) -> dict[str, int]:
        """Housekeeping: expire past events, merge exact duplicates, enforce the note limit."""
        cutoff = (dates._today(now) - timedelta(days=1)).isoformat()
        expired = merged = 0
        with self._connect() as conn:
            for row in conn.execute(
                "SELECT id FROM notes WHERE active = 1 AND due_at IS NOT NULL AND due_at < ?", (cutoff,)
            ).fetchall():
                self._deactivate(conn, int(row["id"]))
                expired += 1
            seen: dict[tuple[str, str], int] = {}
            for row in conn.execute(
                """
                SELECT id, kind, lower(text) AS t FROM notes WHERE active = 1
                ORDER BY importance DESC, uses DESC, updated_at DESC
                """
            ).fetchall():
                key = (row["kind"], row["t"])
                if key in seen:
                    self._deactivate(conn, int(row["id"]))
                    merged += 1
                else:
                    seen[key] = int(row["id"])
            before = conn.execute("SELECT COUNT(*) FROM notes WHERE active = 1").fetchone()[0]
            self._prune_notes(conn)
            pruned = before - conn.execute("SELECT COUNT(*) FROM notes WHERE active = 1").fetchone()[0]
        result = {"expired": expired, "merged": merged, "pruned": pruned}
        if any(result.values()):
            self.rebuild_core_card()
        return result

    def forget(self, query: str, limit: int = 5) -> list[dict[str, Any]]:
        """Deactivate the notes that best match ``query`` (>= 60% of its words). Returns what was removed."""
        query_words = _words(query)
        if not query_words:
            return []
        rows = self._fts_candidates(sorted(query_words), limit=20, is_open_loop=None)
        scored = []
        for row in rows:
            coverage = len(query_words & _words(row["text"])) / len(query_words)
            if coverage >= 0.6:
                scored.append((coverage, row))
        scored.sort(key=lambda item: item[0], reverse=True)
        removed = [row for _, row in scored[:limit]]
        if removed:
            with self._connect() as conn:
                for row in removed:
                    self._deactivate(conn, int(row["id"]))
            self.rebuild_core_card()
        return [{"id": row["id"], "text": row["text"]} for row in removed]

    def list_notes(self, include_inactive: bool = False, limit: int = 300) -> list[dict[str, Any]]:
        where = "" if include_inactive else "WHERE active = 1"
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT {self._NOTE_COLUMNS} FROM notes {where} "
                "ORDER BY active DESC, importance DESC, updated_at DESC LIMIT ?",
                (max(1, int(limit)),),
            ).fetchall()
        return [dict(row) | {"display": self._display(dict(row))} for row in rows]

    def get_note(self, note_id: int) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                f"SELECT {self._NOTE_COLUMNS} FROM notes WHERE id = ?", (int(note_id),)
            ).fetchone()
        return dict(row) if row else None

    def edit_note(self, note_id: int, text: str) -> bool:
        """Change a note's wording (manual edit). Raises ValueError for invalid text."""
        cleaned = _clean(text)
        if _word_count(cleaned) > 30 or not is_valid_note(cleaned):
            raise ValueError("Note must be a third-person sentence of 4-30 words about the user.")
        with self._connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM notes WHERE id = ? AND active = 1", (int(note_id),)
            ).fetchone()
            if not exists:
                return False
            self._rewrite_note(conn, int(note_id), cleaned)
            conn.execute("UPDATE notes SET source = 'manual' WHERE id = ?", (int(note_id),))
        if self.semantic_enabled:  # outside the write transaction (model call)
            with self._connect() as conn:
                self._compute_embeddings(conn, [int(note_id)])
        self.rebuild_core_card()
        return True

    def delete_note(self, note_id: int) -> bool:
        """Deactivate a note (kept as inactive history). False if unknown/already inactive."""
        with self._connect() as conn:
            row = conn.execute("SELECT 1 FROM notes WHERE id = ? AND active = 1", (int(note_id),)).fetchone()
            if not row:
                return False
            self._deactivate(conn, int(note_id))
        self.rebuild_core_card()
        return True

    def add_note(self, kind: str, text: str, when: str | None = None) -> int:
        """Add a manual note (importance 3). Raises ValueError if it is rejected as invalid/duplicate."""
        op = {"op": "add", "kind": kind, "text": text, "importance": 3, "source": "manual"}
        if when:
            op["when"] = when
        with self._connect() as conn:
            result, note_id = self._apply_operation(conn, op)
            if note_id is not None:
                self._prune_notes(conn)
        if not result.get("added") and not result.get("updated"):
            raise ValueError("Note rejected (invalid kind/text or already known).")
        if note_id is not None and self.semantic_enabled:
            with self._connect() as conn:
                self._compute_embeddings(conn, [note_id])
        self.rebuild_core_card()
        return int(note_id)

    def add_episode(self, summary: str, started_at: str, ended_at: str | None = None, turns: int = 0) -> int:
        summary = _clean(summary)
        if not summary:
            raise ValueError("Empty episode summary.")
        with self._connect() as conn:
            cursor = conn.execute(
                "INSERT INTO episodes(started_at, ended_at, turns, summary) VALUES (?, ?, ?, ?)",
                (started_at, ended_at or _now_iso(), int(turns), summary[:1200]),
            )
            conn.execute(
                "DELETE FROM episodes WHERE id NOT IN (SELECT id FROM episodes ORDER BY id DESC LIMIT ?)",
                (_MAX_EPISODES,),
            )
            return int(cursor.lastrowid)

    def last_episode(self) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, started_at, ended_at, turns, summary FROM episodes ORDER BY id DESC LIMIT 1"
            ).fetchone()
        return dict(row) if row else None

    def list_episodes(self, limit: int = 20) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT id, started_at, ended_at, turns, summary FROM episodes ORDER BY id DESC LIMIT ?",
                (max(1, int(limit)),),
            ).fetchall()
        return [dict(row) for row in rows]

    def delete_episode(self, episode_id: int) -> bool:
        with self._connect() as conn:
            return conn.execute("DELETE FROM episodes WHERE id = ?", (int(episode_id),)).rowcount > 0
