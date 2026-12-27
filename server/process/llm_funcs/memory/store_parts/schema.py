"""Database schema, migrations and the full-text index."""

from __future__ import annotations

import logging
import sqlite3

from . import LOGGER_NAME
from .common import _SCHEMA_VERSION, _V3_COLUMNS

logger = logging.getLogger(LOGGER_NAME)


class SchemaMixin:
    """Database schema, migrations and the full-text index. Part of MemoryStore."""

    def _init_db(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS notes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    kind TEXT NOT NULL,
                    text TEXT NOT NULL,
                    active INTEGER NOT NULL DEFAULT 1,
                    is_open_loop INTEGER NOT NULL DEFAULT 0,
                    uses INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    embedding_json TEXT
                )
                """
            )
            conn.execute(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts
                USING fts5(
                    text,
                    kind,
                    tokenize='porter unicode61'
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_notes_active ON notes(active, is_open_loop, updated_at)"
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_notes_kind ON notes(kind, active)")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS episodes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    started_at TEXT NOT NULL,
                    ended_at TEXT NOT NULL,
                    turns INTEGER NOT NULL DEFAULT 0,
                    summary TEXT NOT NULL
                )
                """
            )
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            # v2: notes written before validation/grounding existed contained
            # hallucinated facts. Deactivate (not delete) them once.
            if version < 2:
                conn.execute("UPDATE notes SET active = 0 WHERE active = 1")
            # v3: structured fields (subject/attr/due_at/importance/source), episodes table.
            self._migrate_columns(conn)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_notes_key ON notes(subject, attr, active)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_notes_due ON notes(due_at, active)")
            if version < _SCHEMA_VERSION:
                conn.execute(f"PRAGMA user_version = {_SCHEMA_VERSION}")
            self._sync_fts(conn)

    @staticmethod
    def _migrate_columns(conn: sqlite3.Connection) -> None:
        existing = {row["name"] for row in conn.execute("PRAGMA table_info(notes)")}
        for name, ddl in _V3_COLUMNS.items():
            if name not in existing:
                conn.execute(f"ALTER TABLE notes ADD COLUMN {name} {ddl}")

    def _sync_fts(self, conn: sqlite3.Connection) -> None:
        """Full rebuild of the search index (active notes only).

        Only needed at startup / after external edits. Normal writes keep the
        index in step incrementally via _fts_add / _fts_remove.
        """
        conn.execute("DELETE FROM notes_fts")
        conn.executemany(
            "INSERT INTO notes_fts(rowid, text, kind) VALUES (?, ?, ?)",
            [
                (row["id"], row["text"], row["kind"])
                for row in conn.execute("SELECT id, text, kind FROM notes WHERE active = 1").fetchall()
            ],
        )

    @staticmethod
    def _fts_add(conn: sqlite3.Connection, note_id: int, text: str, kind: str) -> None:
        conn.execute(
            "INSERT INTO notes_fts(rowid, text, kind) VALUES (?, ?, ?)",
            (note_id, text, kind),
        )

    @staticmethod
    def _fts_remove(conn: sqlite3.Connection, note_id: int) -> None:
        conn.execute("DELETE FROM notes_fts WHERE rowid = ?", (note_id,))
