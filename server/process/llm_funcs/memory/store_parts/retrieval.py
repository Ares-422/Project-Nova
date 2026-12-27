"""Searching and ranking notes."""

from __future__ import annotations

import json
import logging
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from ...shared.optional_deps import has_module
from .. import dates
from . import LOGGER_NAME
from .common import _clean, _now_iso, _words, is_valid_note

logger = logging.getLogger(LOGGER_NAME)


class RetrievalMixin:
    """Searching and ranking notes. Part of MemoryStore."""

    def retrieve(
        self,
        query: str,
        *,
        include_open_loop: bool = False,
        include_lore: bool = False,
        lorebook_path: Path | None = None,
    ) -> dict[str, Any]:
        core_card = self.read_core_card()
        notes = self.search_notes(query, limit=self.retrieval_limit)
        note_ids = [item["id"] for item in notes]
        if note_ids:
            try:
                self._mark_used(note_ids)
            except sqlite3.Error as exc:  # usage stats must never break a chat turn
                logger.warning("[memory] Could not update note usage: %s", exc)
        open_loops = self.get_open_loops() if include_open_loop else []
        return {
            "core_card": core_card,
            "open_loop": open_loops[0] if open_loops else "",
            "open_loops": open_loops,
            # no point repeating a note that is already shown as open loop
            "notes": [d for d in (self._display(item) for item in notes) if d not in open_loops],
            "lore": self.search_lore(query, lorebook_path) if include_lore else [],
        }

    @staticmethod
    def _display(row: dict[str, Any]) -> str:
        """Note text with its resolved date, e.g. 'User has an exam on Friday (Fri 2026-11-27)'."""
        text = _clean(row.get("text", ""))
        when = dates.describe(row.get("due_at"))
        return f"{text} ({when})" if when else text

    def get_open_loops(self, limit: int = 3, now: datetime | None = None) -> list[str]:
        """Pending future items, soonest first. Expired events are skipped."""
        cutoff = (dates._today(now) - timedelta(days=1)).isoformat()
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT text, due_at
                FROM notes
                WHERE active = 1 AND is_open_loop = 1
                  AND (due_at IS NULL OR due_at >= ?)
                ORDER BY (due_at IS NULL), due_at, importance DESC, uses DESC, updated_at DESC
                LIMIT ?
                """,
                (cutoff, limit),
            ).fetchall()
        return [self._display(dict(row)) for row in rows if is_valid_note(row["text"])]

    def get_open_loop(self) -> str:
        loops = self.get_open_loops(limit=1)
        return loops[0] if loops else ""

    def search_lore(self, query: str, lorebook_path: Path | None, limit: int = 3) -> list[str]:
        if not lorebook_path or not lorebook_path.is_file():
            return []
        try:
            entries = json.loads(lorebook_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        query_words = _words(query)
        if not query_words:
            return []
        matches = []
        for entry in entries if isinstance(entries, list) else []:
            if not isinstance(entry, dict):
                continue
            keyword = _clean(entry.get("0", ""))
            text = _clean(entry.get("1", ""))
            if keyword and text and _words(keyword) & query_words:
                matches.append(f"{keyword}: {text}")
        return matches[:limit]

    def search_notes(self, query: str, limit: int = 3) -> list[dict[str, Any]]:
        terms = self._match_terms(query)
        if not terms:
            return []
        # open loops are searchable too: an upcoming exam must come up when the user mentions it
        rows = self._fts_candidates(terms, limit=max(limit * 4, 8), is_open_loop=None)
        ranked = self._rank_rows(rows, query)
        ranked = [
            row for row in ranked if is_valid_note(row["text"]) and not dates.is_expired(row.get("due_at"))
        ]
        good = ranked[:limit]
        if len(good) < 2 and self.semantic_enabled:
            semantic_rows = self._semantic_candidates(query, exclude_ids={row["id"] for row in good})
            ranked_ids = {row["id"] for row in good}
            for row in semantic_rows:
                if row["id"] in ranked_ids:
                    continue
                good.append(row)
                ranked_ids.add(row["id"])
                if len(good) >= limit:
                    break
        return good[:limit]

    def _fts_candidates(
        self,
        terms: list[str],
        limit: int,
        is_open_loop: bool | None,
        conn: sqlite3.Connection | None = None,
    ) -> list[dict[str, Any]]:
        """FTS lookup. Pass ``conn`` inside a write transaction to also see its pending rows."""
        match_query = " OR ".join(f'"{term}"' for term in terms)
        with self._reuse_or_connect(conn) as conn:
            rows = conn.execute(
                """
                SELECT
                    notes.id,
                    notes.kind,
                    notes.text,
                    notes.uses,
                    notes.updated_at,
                    notes.is_open_loop,
                    notes.due_at,
                    notes.importance,
                    notes.subject,
                    notes.attr,
                    bm25(notes_fts) AS bm25
                FROM notes_fts
                JOIN notes ON notes_fts.rowid = notes.id
                WHERE notes_fts MATCH ?
                  AND notes.active = 1
                  AND (? IS NULL OR notes.is_open_loop = ?)
                ORDER BY bm25(notes_fts)
                LIMIT ?
                """,
                (
                    match_query,
                    None if is_open_loop is None else int(bool(is_open_loop)),
                    None if is_open_loop is None else int(bool(is_open_loop)),
                    limit,
                ),
            ).fetchall()
        return [dict(row) for row in rows]

    def _rank_rows(self, rows: list[dict[str, Any]], query: str = "") -> list[dict[str, Any]]:
        ranked: list[dict[str, Any]] = []
        query_words = _words(query)
        for row in rows:
            bm25 = abs(float(row.get("bm25", 10.0)))
            # FTS5 bm25 is negative; larger magnitude = better match.
            lexical = bm25 / (1.0 + bm25)
            if query_words:
                # IDF is weak in small tables, so also credit query-term coverage.
                coverage = len(query_words & _words(str(row.get("text", "")))) / len(query_words)
                lexical = max(lexical, coverage)
            age_days = self._age_days(str(row.get("updated_at", "")))
            recency = 1.0 / (1.0 + (age_days / 30.0))
            uses = min(int(row.get("uses", 0)), 10) / 10.0
            importance = (max(1, min(3, int(row.get("importance") or 1))) - 1) * 0.05
            score = lexical * 0.72 + recency * 0.18 + uses * 0.10 + importance
            if score >= self.min_score:
                row["score"] = score
                ranked.append(row)
        ranked.sort(key=lambda item: (item["score"], item.get("uses", 0)), reverse=True)
        return ranked

    def _semantic_candidates(self, query: str, exclude_ids: set[int]) -> list[dict[str, Any]]:
        embedder = self._get_embedder()
        if embedder is None or not has_module("numpy"):
            return []
        import numpy as np

        query_embedding = self._embed_text(query, embedder)
        if query_embedding is None:
            return []
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, kind, text, uses, updated_at, due_at, importance, embedding_json
                FROM notes
                WHERE active = 1
                  AND is_open_loop = 0
                  AND embedding_json IS NOT NULL
                """
            ).fetchall()
        ranked = []
        for row in rows:
            note_id = int(row["id"])
            if note_id in exclude_ids:
                continue
            try:
                vector = np.array(json.loads(row["embedding_json"]), dtype=float)
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
            denom = float(np.linalg.norm(query_embedding) * np.linalg.norm(vector))
            if denom <= 0:
                continue
            similarity = float(np.dot(query_embedding, vector) / denom)
            if (
                similarity < self.semantic_min_score
                or not is_valid_note(row["text"])
                or dates.is_expired(row["due_at"])
            ):
                continue
            ranked.append(
                {
                    "id": note_id,
                    "kind": row["kind"],
                    "text": row["text"],
                    "uses": row["uses"],
                    "updated_at": row["updated_at"],
                    "due_at": row["due_at"],
                    "importance": row["importance"],
                    "score": similarity,
                }
            )
        ranked.sort(key=lambda item: (item["score"], item.get("uses", 0)), reverse=True)
        return ranked

    def _mark_used(self, note_ids: list[int]) -> None:
        if not note_ids:
            return
        with self._connect() as conn:
            conn.executemany(
                "UPDATE notes SET uses = uses + 1, updated_at = ? WHERE id = ?",
                [(_now_iso(), note_id) for note_id in note_ids],
            )

    @staticmethod
    def _match_terms(text: str) -> list[str]:
        return sorted(_words(text))

    @staticmethod
    def _age_days(value: str) -> float:
        try:
            timestamp = datetime.fromisoformat(value)
        except ValueError:
            return 365.0
        now = datetime.now(timezone.utc)
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        return max(0.0, (now - timestamp).total_seconds() / 86400.0)
