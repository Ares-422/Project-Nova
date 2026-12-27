"""The always-loaded core card file."""

from __future__ import annotations

import logging
import os
from pathlib import Path

from . import LOGGER_NAME
from .common import _AUTO_MARKER, _DEFAULT_CORE_CARD, _trim_words, is_valid_note

logger = logging.getLogger(LOGGER_NAME)


class CoreCardMixin:
    """The always-loaded core card file. Part of MemoryStore."""

    def _ensure_core_card_file(self) -> None:
        if not self.core_card_path:
            return
        if self.core_card_path.is_file():
            return
        self.core_card_path.parent.mkdir(parents=True, exist_ok=True)
        self.core_card_path.write_text(_DEFAULT_CORE_CARD, encoding="utf-8")

    def read_core_card(self, token_limit: int = 100) -> str:
        if not self.core_card_path or not self.core_card_path.is_file():
            return ""
        try:
            raw = self.core_card_path.read_text(encoding="utf-8")
        except OSError:
            return ""
        lines = []
        for line in raw.splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if stripped.endswith(":"):
                continue
            lines.append(stripped)
        return _trim_words(" ".join(lines), token_limit)

    def rebuild_core_card(self) -> str:
        if not self.core_card_path:
            return ""
        self._ensure_core_card_file()
        manual_lines = []
        if self.core_card_path.is_file():
            try:
                raw = self.core_card_path.read_text(encoding="utf-8")
            except OSError:
                raw = _DEFAULT_CORE_CARD
            before, _, _ = raw.partition(_AUTO_MARKER)
            manual_lines = [line.rstrip() for line in before.splitlines()]
        auto_lines = self._build_auto_core_card_lines()
        content = "\n".join(manual_lines).rstrip()
        if content:
            content += "\n"
        content += _AUTO_MARKER
        if auto_lines:
            content += "\n" + "\n".join(auto_lines)
        content += "\n"
        self._atomic_write(self.core_card_path, content)
        return self.read_core_card()

    @staticmethod
    def _atomic_write(path: Path, content: str) -> None:
        """Write via temp file + replace so a crash never leaves a half-written card."""
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(content, encoding="utf-8")
        os.replace(tmp, path)

    def _build_auto_core_card_lines(self) -> list[str]:
        with self._connect() as conn:
            people = [
                row["text"]
                for row in conn.execute(
                    """
                    SELECT text
                    FROM notes
                    WHERE active = 1 AND is_open_loop = 0 AND kind = 'person'
                    ORDER BY importance DESC, uses DESC, updated_at DESC
                    LIMIT 20
                    """
                )
            ]
            threads = [
                row["text"]
                for row in conn.execute(
                    """
                    SELECT text
                    FROM notes
                    WHERE active = 1 AND is_open_loop = 0 AND kind = 'thread'
                    ORDER BY importance DESC, uses DESC, updated_at DESC
                    LIMIT 20
                    """
                )
            ]
            facts = [
                row["text"]
                for row in conn.execute(
                    """
                    SELECT text
                    FROM notes
                    WHERE active = 1 AND is_open_loop = 0 AND kind = 'fact'
                    ORDER BY importance DESC, uses DESC, updated_at DESC
                    LIMIT 20
                    """
                )
            ]
        people = [t for t in people if is_valid_note(t)][:2]
        threads = [t for t in threads if is_valid_note(t)][:3]
        facts = [t for t in facts if is_valid_note(t)][:2]
        lines: list[str] = []
        if people:
            lines.append("Important people: " + "; ".join(people))
        if threads:
            lines.append("Ongoing topics: " + "; ".join(threads))
        if facts:
            lines.append("Remember: " + "; ".join(facts))
        trimmed = _trim_words(" ".join(lines), 90)
        return [trimmed] if trimmed else []
