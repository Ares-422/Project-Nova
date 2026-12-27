"""
core/history.py – Conversation history persistence & long-term-memory buffer.

Extracted from the former llm_system.py (god object). HistoryMixin is
inherited by core.system.AISystem and expects on self, among others:
    self.history_file, self.memory_session, self._session_started_at,
    self._update_debug_state()

For assistant messages the history file contains exclusively the
cleaned speak text without [EMOTION:], [EXPRESSION:] and [ANIMATION:] tags.
The tags belong to the runtime control of VRM/TTS and must not be written back
into the conversation history, because otherwise the model could imitate them
in later responses.
"""

from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path

from ..shared.output_tags import strip_tags

logger = logging.getLogger("ai_system")


# Also removes invalid or model-invented control tags.
# This way a faulty LLM output cannot re-enter the prompt via the history.
_CONTROL_TAG_RE = re.compile(
    r"\[(?:EMOTION|EXPRESSION|ANIMATION)\s*:[^\]]*\]",
    re.IGNORECASE,
)


def get_history_file_path(char_config: dict, project_root: str) -> str:
    fallback = "conversation_history.json"
    raw = char_config.get("history_file", fallback)
    p = Path(raw)

    if not p.is_absolute():
        p = Path(project_root) / p
    else:
        drive = p.drive

        if drive and not os.path.exists(drive + "\\"):
            logger.warning(f"[warn] Drive unavailable: {drive} — switching to project-relative")
            p = Path(project_root) / fallback

        elif p.name == "" or p == Path(drive + "\\"):
            logger.warning("[warn] Invalid history path — switching to project-relative")
            p = Path(project_root) / fallback

    p.parent.mkdir(parents=True, exist_ok=True)
    return str(p)


class HistoryMixin:
    """
    Persists conversation history and feeds the LTM buffer.

    Only usable as a mixin of AISystem.
    """

    def _current_session_history(
        self,
        history: list[dict[str, str]],
    ) -> list[dict[str, str]]:
        """
        Returns exclusively messages of the current session.

        Messages without a timestamp come from older history versions
        and are therefore likewise not used as the current API history.
        """
        memory_session = getattr(self, "memory_session", None)
        if memory_session is not None:
            return memory_session.history_snapshot()

        session_started_at = getattr(self, "_session_started_at", "")

        if not session_started_at:
            return history

        return [msg for msg in history if msg.get("timestamp", "") >= session_started_at]

    @staticmethod
    def _extract_recent_pairs(
        messages: list[dict[str, str]],
        n: int = 5,
    ) -> list[list[str]]:
        """
        Extracts the last n user/assistant pairs.

        Assistant contents are cleaned in the process, so that control tags never
        reach the memory/prompt layer as part of the conversation content.
        """
        pairs: list[list[str]] = []

        for i in range(len(messages) - 1):
            user_msg = messages[i]
            assistant_msg = messages[i + 1]

            if user_msg.get("role") == "user" and assistant_msg.get("role") == "assistant":
                user_content = str(user_msg.get("content", ""))
                assistant_content = HistoryMixin._extract_clean_text(str(assistant_msg.get("content", "")))

                pairs.append(
                    [
                        user_content,
                        assistant_content,
                    ]
                )

        return pairs[-n:]

    def _persist_turn(
        self,
        user_input: str,
        ai_response: str,
        history: list[dict[str, str]],
        store_memory: bool = True,
        internal: bool = False,
    ) -> None:
        """
        Persists a chat turn.

        Important:
        - ai_response may still contain the tags for debugging/runtime.
        - In JSON history and LTM, however, exclusively cleaned text is
          stored.
        """
        self._update_debug_state(last_ai_response=ai_response)

        memory_session = getattr(self, "memory_session", None)
        if memory_session is not None:
            if internal:  # Nova spoke on her own: there is no user message to store or learn from
                memory_session.record_assistant(self._extract_clean_text(ai_response))
            else:
                memory_session.record(user_input, self._extract_clean_text(ai_response))
            self.save_conversation_history(memory_session.persistable_history())
            return

    @staticmethod
    def _extract_clean_text(ai_response: str) -> str:
        """
        Removes all runtime control tags from an assistant response.

        The shared strip_tags() parser is used first.
        Then an additional regex also removes unknown or
        incorrectly formatted control tags.

        Example:

            [EMOTION:majestic] Hello!
            [EXPRESSION:smug] How are you?
            [ANIMATION:bounce]

        becomes:

            Hello!
            How are you?
        """
        if not ai_response:
            return ""

        text = str(ai_response)

        # Normal central tag parser.
        try:
            text = strip_tags(text)
        except Exception:
            logger.exception("[history] strip_tags() failed; falling back to regex cleanup.")

        # Safety net for invalid/invented tag values.
        text = _CONTROL_TAG_RE.sub("", text)

        # No unnecessary spaces from removed tags.
        text = re.sub(r"[ \t]{2,}", " ", text)
        text = re.sub(r"\n[ \t]+", "\n", text)

        return text.strip()

    def load_conversation_history(
        self,
    ) -> list[dict[str, str]]:
        if os.path.isfile(self.history_file):
            try:
                with open(
                    self.history_file,
                    encoding="utf-8",
                ) as f:
                    data = json.load(f)

                if not isinstance(data, list):
                    logger.error("[history] Invalid history format: expected a list.")
                    return []

                # Do not carry defective entries into the pipeline.
                valid_messages: list[dict[str, str]] = []

                for msg in data:
                    if not isinstance(msg, dict):
                        continue

                    role = msg.get("role")

                    if role not in ("user", "assistant"):
                        continue

                    content = str(msg.get("content", ""))

                    # Clean up already existing old assistant tags once
                    # during loading. This also repairs old
                    # conversation_history.json files.
                    if role == "assistant":
                        content = self._extract_clean_text(content)

                    valid_messages.append(
                        {
                            "role": role,
                            "content": content,
                            "timestamp": str(msg.get("timestamp", "")),
                        }
                    )

                return valid_messages

            except json.JSONDecodeError as e:
                logger.error(
                    "[history] Invalid JSON: %s",
                    e,
                )

            except OSError as e:
                logger.error(
                    "[history] History load failed: %s",
                    e,
                )

            except Exception as e:
                logger.error("[history] History load: %s", e, exc_info=True)

        return []

    def save_conversation_history(
        self,
        messages: list[dict[str, str]],
    ) -> None:
        """
        Saves the history.

        Before writing, assistant messages are cleaned once more.
        This way no other caller can smuggle control tags permanently
        into the JSON file.
        """
        sanitized_messages: list[dict[str, str]] = []

        for msg in messages:
            if not isinstance(msg, dict):
                continue

            role = msg.get("role")

            if role not in ("user", "assistant"):
                continue

            content = str(msg.get("content", ""))

            if role == "assistant":
                content = self._extract_clean_text(content)

            sanitized_messages.append(
                {
                    "role": role,
                    "content": content,
                    "timestamp": str(msg.get("timestamp", "")),
                }
            )

        try:
            with open(
                self.history_file,
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(
                    sanitized_messages,
                    f,
                    indent=2,
                    ensure_ascii=False,
                )

        except OSError as e:
            logger.error(
                "[history] History save failed: %s",
                e,
            )

        except (TypeError, ValueError) as e:
            logger.error(
                "[history] History save: %s",
                e,
            )
