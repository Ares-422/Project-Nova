"""Log output around one LLM request and reply."""

from __future__ import annotations

import json
import logging
from typing import Any

from process.llm_funcs.shared.console import FILE_ONLY, panel

from . import LOGGER_NAME

logger = logging.getLogger(LOGGER_NAME)


def _log_api_request(msg_id: str, ai_system: Any) -> None:
    """Log the exact request body captured by the LLM client."""
    try:
        with ai_system._debug_lock:
            api_request = ai_system._debug_state.get("last_api_request")
    except AttributeError:
        logger.warning("[%s] API request details are unavailable", msg_id)
        return

    if api_request is None:
        logger.warning("[%s] API request details are unavailable", msg_id)
        return

    try:
        formatted_request = json.dumps(api_request, ensure_ascii=False, indent=2)
    except (TypeError, ValueError) as exc:
        logger.warning("[%s] API request could not be formatted for logging: %s", msg_id, exc)
        return

    body = api_request.get("json", api_request) if isinstance(api_request, dict) else {}
    messages = body.get("messages")
    logger.info(
        "[llm] %s request: %s message(s), %d characters (full request in chat_system.log)",
        msg_id,
        len(messages) if messages is not None else "?",
        len(formatted_request),
    )
    logger.info("[%s] EXACT API REQUEST:\n%s", msg_id, formatted_request, extra=FILE_ONLY)


def _shorten(text: str, limit: int = 160) -> str:
    flat = " ".join(str(text).split())
    return flat if len(flat) <= limit else f"{flat[: limit - 1]}…"


def _log_reply(msg_id: str, llm_output: str, speaker: str) -> None:
    """Console: what the avatar says. Log file: additionally the raw answer."""
    try:
        from process.llm_funcs.cli.llm_scr import _extract_text_for_cli

        clean_text, expression = _extract_text_for_cli(llm_output)
        logger.info("[%s] RAW-RESPONSE:\n%s", msg_id, llm_output, extra=FILE_ONLY)
        logger.info("[reply] %s", panel(f"{speaker} · {expression}", [("", clean_text.strip())]))
    except Exception as exc:  # pure logging must never stop the pipeline
        logger.warning("[reply] %s response logging failed: %s", msg_id, exc, exc_info=True)
        logger.info("[reply] %s: %s", speaker, _shorten(llm_output))
