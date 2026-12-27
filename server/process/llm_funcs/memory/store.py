"""SQLite-backed long-term memory for Nova."""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from .store_parts.common import (  # noqa: F401 - part of this module's interface
    _BUSY_TIMEOUT_S,
    VALID_KINDS_SET,
    _clean,
    _now_iso,
    _word_count,
    _words,
    is_valid_note,
)
from .store_parts.core_card import CoreCardMixin
from .store_parts.embeddings import EmbeddingMixin
from .store_parts.ingest import IngestMixin
from .store_parts.management import ManagementMixin
from .store_parts.retrieval import RetrievalMixin
from .store_parts.schema import SchemaMixin

logger = logging.getLogger(__name__)


class MemoryStore(SchemaMixin, CoreCardMixin, RetrievalMixin, IngestMixin, EmbeddingMixin, ManagementMixin):
    """Small SQLite store for core card, notes, and open loops."""

    def __init__(
        self,
        db_path: Path,
        core_card_path: Path | None = None,
        semantic_enabled: bool = False,
        semantic_model_name: str = "sentence-transformers/all-MiniLM-L6-v2",
        note_limit: int = 300,
        retrieval_limit: int = 3,
        min_score: float = 0.45,
        semantic_min_score: float = 0.58,
    ) -> None:
        self.db_path = Path(db_path)
        self.core_card_path = Path(core_card_path) if core_card_path else None
        self.semantic_enabled = bool(semantic_enabled)
        self.semantic_model_name = semantic_model_name
        self.note_limit = max(50, int(note_limit))
        self.retrieval_limit = max(1, int(retrieval_limit))
        self.min_score = float(min_score)
        self.semantic_min_score = float(semantic_min_score)
        self._embedder: Any | None = None
        self._init_db()
        self.maintain()
        self._ensure_core_card_file()
        if self.core_card_path:
            self.rebuild_core_card()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        """Short-lived connection: commit on success, rollback on error, ALWAYS close.

        (``with sqlite3.connect()`` alone only manages the transaction and leaks
        the connection. Chat thread and background worker both write, so a busy
        timeout keeps brief overlaps from raising "database is locked".)
        """
        conn = sqlite3.connect(str(self.db_path), timeout=_BUSY_TIMEOUT_S)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys=ON")
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    @contextmanager
    def _reuse_or_connect(self, conn: sqlite3.Connection | None) -> Iterator[sqlite3.Connection]:
        if conn is not None:
            yield conn
        else:
            with self._connect() as fresh:
                yield fresh

    # ------------------------------------------------------------------ #
    #  Maintenance                                                         #
    # ------------------------------------------------------------------ #

    # ------------------------------------------------------------------ #
    #  Inspector API (list / edit / delete / add)                          #
    # ------------------------------------------------------------------ #

    _NOTE_COLUMNS = (
        "id, kind, text, active, is_open_loop, uses, created_at, updated_at, "
        "subject, attr, due_at, importance, source, superseded_by"
    )

    # ------------------------------------------------------------------ #
    #  Episodes (one short summary per past session)                       #
    # ------------------------------------------------------------------ #
