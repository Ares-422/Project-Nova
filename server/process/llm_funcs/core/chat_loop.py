"""
core/chat_loop.py – Chat orchestration, LLM call.

Extracted from the former llm_system.py (god object). ChatLoopMixin is
inherited by core.system.AISystem and expects on self, among others:
    self.is_initialized, self.initialization_error, self.ai_client,
    self.memory_session, self._build_api_messages(), self._persist_turn(),
    self._extract_clean_text(), self.load_conversation_history(),
    self._current_session_history(), self._extract_recent_pairs()
"""

from __future__ import annotations

import logging
import re
import traceback

from ..ai.exceptions import AIResponseError
from ..shared.output_tags import DRAMA_WORD_TAGS, limit_sentences, normalize_tags
from .exceptions import ChatError

logger = logging.getLogger("ai_system")

_SENTENCE_END = re.compile(r"[.!?…][\"')\]]*")
# Closing Drama-3 word tags at the end of the response ("...closer.</whisper>")
_TRAILING_WORD_TAGS = re.compile(r"(?:</(?:" + "|".join(DRAMA_WORD_TAGS) + r")>\s*)+$", re.IGNORECASE)


def _trim_incomplete(text: str) -> str:
    """Cut a reply that hit the token limit back to its last full sentence."""
    text = (text or "").rstrip()
    # A trailing </whisper> etc. is not part of the sentence: without this
    # check a complete response would be trimmed back to before the tag.
    core = _TRAILING_WORD_TAGS.sub("", text).rstrip()
    if not core or _SENTENCE_END.search(core[-3:]) or core.endswith("]"):
        return text
    ends = list(_SENTENCE_END.finditer(text))
    if ends and ends[-1].end() >= 20:
        return text[: ends[-1].end()]
    return text


def _extract_response_content(response) -> str:
    """Extract text from OpenAI objects and plain/dict-compatible provider responses."""
    if isinstance(response, str):
        return response
    if isinstance(response, dict):
        choices = response.get("choices") or []
        if choices:
            message = choices[0].get("message") or {}
            return message.get("content", "") or ""
        return response.get("content", "") or ""

    choices = getattr(response, "choices", None)
    if choices:
        message = getattr(choices[0], "message", None)
        if isinstance(message, dict):
            return message.get("content", "") or ""
        return getattr(message, "content", "") or ""
    return getattr(response, "content", "") or ""


class ChatLoopMixin:
    """Orchestrates a single chat turn. Only usable as a mixin of AISystem."""

    def chat(self, user_input: str, *, internal: bool = False) -> str:
        if not self.is_initialized:
            raise ChatError(f"System not initialized: {self.initialization_error}")

        user_input = user_input.strip()
        logger.debug(f"[chat] User: {user_input[:60]}…")

        history = self.load_conversation_history()

        try:
            final_text = self._execute_chat_loop(user_input)
            self._persist_turn(user_input, final_text, history, store_memory=True, internal=internal)
            return final_text
        except AIResponseError as e:
            logger.error(f"[chat] AI Response failed: {e}")
            return "I'm experiencing technical difficulties."
        except Exception as e:
            logger.error(f"[chat] Unexpected error: {e}\n{traceback.format_exc()}")
            raise ChatError("Chat pipeline failed.") from e

    def _execute_chat_loop(self, user_input: str) -> str:
        history = self.load_conversation_history()
        api_msgs = self._build_api_messages(user_input, history)
        return self._call_llm(api_msgs)

    def _max_reply_sentences(self) -> int:
        try:
            return int(self.configs.system_config.get("optimization", {}).get("max_reply_sentences", 0))
        except (AttributeError, TypeError, ValueError):
            return 0

    def _call_llm(self, api_msgs: list[dict[str, str]]) -> str:
        """API call (may raise AIResponseError -> fail fast)."""
        self._update_debug_state(last_api_request=None)
        try:
            response = self.ai_client.get_response(api_msgs)
        finally:
            self._update_debug_state(last_api_request=self.ai_client.last_request)
        content = _extract_response_content(response)
        return normalize_tags(limit_sentences(_trim_incomplete(content), self._max_reply_sentences()))
