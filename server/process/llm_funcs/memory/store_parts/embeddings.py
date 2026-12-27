"""Optional semantic embeddings."""

from __future__ import annotations

import json
import logging
import sqlite3
from typing import Any

from ...shared.optional_deps import has_module
from . import LOGGER_NAME
from .common import _clean

logger = logging.getLogger(LOGGER_NAME)


class EmbeddingMixin:
    """Optional semantic embeddings. Part of MemoryStore."""

    def _compute_embeddings(self, conn: sqlite3.Connection, note_ids: list[int]) -> None:
        embedder = self._get_embedder()
        if embedder is None:
            return
        rows = conn.execute(
            f"""
            SELECT id, text
            FROM notes
            WHERE id IN ({",".join("?" for _ in note_ids)})
            """,
            note_ids,
        ).fetchall()
        for row in rows:
            vector = self._embed_text(str(row["text"]), embedder)
            if vector is None:
                continue
            conn.execute(
                "UPDATE notes SET embedding_json = ? WHERE id = ?",
                (json.dumps(vector.tolist()), int(row["id"])),
            )

    def get_embedder(self) -> Any | None:
        """Shared sentence embedder (None when semantic memory is off/unavailable)."""
        return self._get_embedder()

    def _get_embedder(self) -> Any | None:
        if not self.semantic_enabled:
            return None
        if self._embedder is not None:
            return self._embedder
        if not has_module("sentence_transformers") or not has_module("numpy"):
            logger.info("[memory] Semantic memory disabled because optional deps are missing.")
            self.semantic_enabled = False
            return None
        try:
            from sentence_transformers import SentenceTransformer

            self._embedder = SentenceTransformer(self.semantic_model_name, device="cpu")
            return self._embedder
        except Exception as exc:
            logger.warning("[memory] Could not initialize semantic memory: %s", exc, exc_info=True)
            self.semantic_enabled = False
            return None

    @staticmethod
    def _embed_text(text: str, embedder: Any) -> Any | None:
        try:
            return embedder.encode(_clean(text), normalize_embeddings=True)
        except Exception as exc:
            logger.warning("[memory] Embedding failed: %s", exc, exc_info=True)
            return None
