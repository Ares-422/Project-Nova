# cli/llm_scr.py
"""
Nova AI CLI entry point and backward-compatibility wrapper.

Runs in two modes, hence absolute instead of relative imports (analogous to
main_chat.py):
  1. As a standalone script (``python cli/llm_scr.py``, see the CPMI plugin
     services/CPMI/plugins/clients/llm_cli.py) - the sys.path block
     directly below ensures an importable `process` package BEFORE any
     local import.
  2. As a module within the project (``process.llm_funcs.cli.llm_scr``,
     see chat_server/core.py) - there `process` is already importable
     thanks to main_chat.py's own sys.path entry.
"""

from __future__ import annotations

import sys
from pathlib import Path

# cli/ -> llm_funcs -> process -> server (the directory that contains `process`
# as a package). Only needed for mode 1 above; in mode 2 it is already provided by
# main_chat.py - the insert is idempotent (see the check below).
_SERVER_DIR = Path(__file__).resolve().parents[3]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

import json
import logging
import queue
import textwrap
import threading
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from process.llm_funcs.core.system import AISystem

# Reuse of the same tag regexes that chat_server/utils.py also
# uses (see fix below in _extract_text_for_cli) - no cross-package
# import from chat_server needed, output_tags.py lives in the same llm_funcs
# package, so the module remains runnable standalone.
from process.llm_funcs.shared.console import full_output, panel
from process.llm_funcs.shared.output_tags import EXPRESSION_RE, strip_tags

logger = logging.getLogger("ai_system")

_debug_lock = threading.Lock()

# ═══════════════════════════════════════════════════════════════════════
#  Layout constants (NO MAGIC NUMBERS / CRYPTIC ABBREVIATIONS)
# ═══════════════════════════════════════════════════════════════════════
MAX_CONSOLE_WIDTH = 72
TEXT_WRAP_WIDTH = MAX_CONSOLE_WIDTH - 4
CONSOLE_INDENT = "  "
BOLD_LINE = "=" * MAX_CONSOLE_WIDTH
DIVIDER_LINE = "-" * MAX_CONSOLE_WIDTH

TRUNC_PROMPT_MAX_LENGTH = 800


# ═══════════════════════════════════════════════════════════════════════
#  Formatting helpers
# ═══════════════════════════════════════════════════════════════════════


def _hdr(label: str, info: str = "") -> str:
    tag = f"[{label}]"
    if info:
        tag += f"  {info}"
    pad = max(0, MAX_CONSOLE_WIDTH - len(tag) - 2)
    return f"{tag}  {'─' * pad}"


def _wrap(text: str, indent: str = CONSOLE_INDENT) -> str:
    lines = []
    for para in text.splitlines():
        if not para.strip():
            lines.append("")
        else:
            lines.extend(
                textwrap.wrap(para, width=TEXT_WRAP_WIDTH, initial_indent=indent, subsequent_indent=indent)
            )
    return "\n".join(lines)


def _trunc(text: str, maxc: int) -> str:
    return text if len(text) <= maxc else text[:maxc].rstrip() + " …"


# ═══════════════════════════════════════════════════════════════════════
#  Memory classification
# ═══════════════════════════════════════════════════════════════════════

# ═══════════════════════════════════════════════════════════════════════
#  Response parsing
# ═══════════════════════════════════════════════════════════════════════


def _extract_text_for_cli(response: str) -> tuple[str, str]:
    """Return (clean_text, expression) from the raw LLM response.

    FIX (see log of 2026-09-11, "[RESPONSE] expression=neutral" despite an
    explicit [EXPRESSION:happy 0.8] tag in the text): this function
    previously expected a JSON output format (parsed.get("text"),
    parsed.get("expression")). That used to be Nova's format, but no longer
    is - chat_server/utils.py has long used the current
    [EMOTION:]/[EXPRESSION:]/[ANIMATION:] bracket system (see
    shared/output_tags.py). json.loads() always failed on bracket tags
    and silently landed in the except fallback (response, "neutral") -
    so the "cleaned" output was never actually cleaned.

    Now: the same building blocks as chat_server/utils.py#parse_llm_output
    (from shared/output_tags.py, no cross-package import needed).
    """
    clean_text = strip_tags(response)
    # Like parse_llm_output: the FIRST [EXPRESSION:...] tag is the
    # starting expression (see chat_server/utils.py, "first_expression_seen").
    m = EXPRESSION_RE.search(response or "")
    expression = m.group(1) if m else "neutral"
    return clean_text, expression


# ═══════════════════════════════════════════════════════════════════════
#  Main print function
# ═══════════════════════════════════════════════════════════════════════


def _print_turn(
    user_input: str,
    full_prompt: str,
    raw_response: str,
    clean_text: str,
    expression: str,
    api_request: dict | None,
) -> None:
    if not full_output():
        # Compact view: what was said and what came back. The dumps go to logs/ai_system.log.
        logger.debug(
            "[cli] EXACT API REQUEST:\n%s", json.dumps(api_request, ensure_ascii=False, indent=2, default=str)
        )
        logger.debug("[cli] RAW-RESPONSE:\n%s", raw_response)
        messages = (api_request or {}).get("json", api_request or {}).get("messages")
        print()
        print(panel(f"Nova · {expression}", [("", clean_text.strip())]))
        print(
            f"  prompt {len(full_prompt)} chars · {len(messages) if messages is not None else '?'} messages"
            " · details in logs/ai_system.log (NOVA_LOG_FULL=1 prints them here)"
        )
        print()
        return

    print()
    print(BOLD_LINE)

    print(_hdr("USER"))
    print(_wrap(user_input))
    print(DIVIDER_LINE)

    prompt_len = len(full_prompt)
    trunc_note = ""
    display_prompt = full_prompt
    if prompt_len > TRUNC_PROMPT_MAX_LENGTH:
        display_prompt = _trunc(full_prompt, TRUNC_PROMPT_MAX_LENGTH)
        trunc_note = f" — truncated, full={prompt_len}"
    print(_hdr("SYSTEM-PROMPT (FULL — AS SENT TO API)", f"{prompt_len} chars{trunc_note}"))
    print(_wrap(display_prompt))
    print(DIVIDER_LINE)

    print(_hdr("EXACT API REQUEST BODY"))
    print(json.dumps(api_request, ensure_ascii=False, indent=2) if api_request else "  (not exposed)")
    print(DIVIDER_LINE)

    print(_hdr("RAW-RESPONSE"))
    print(_wrap(raw_response))
    print(DIVIDER_LINE)

    print(_hdr("RESPONSE", f"expression={expression}"))
    print(_wrap(clean_text))
    print(BOLD_LINE)


# ═══════════════════════════════════════════════════════════════════════
#  System lifecycle
# ═══════════════════════════════════════════════════════════════════════


class AISystemSession:
    """Thread-safe holder for a single AISystem instance."""

    def __init__(self) -> None:
        self._system: AISystem | None = None
        self._lock = threading.Lock()

    def get(self, system_configs: Any) -> AISystem:
        # FIX: require_bootstrap() REMOVED. Fail fast via ImportErrors.
        with self._lock:
            if self._system is None:
                from process.llm_funcs.core.system import AISystem

                logger.debug("[init] Loading AI system ...")
                self._system = AISystem(configs=system_configs)
                logger.debug("[init] AI system ready.")
            return self._system

    def close(self) -> None:
        with self._lock:
            if self._system is not None:
                try:
                    self._system.close()
                except Exception as exc:
                    logger.error("[error] Closing AI system: %s", exc, exc_info=True)
                self._system = None
                logger.info("[info] AI system closed.")


_session = AISystemSession()


def _load_default_system_configs() -> Any:
    """Loads the default configurations for CLI/wrapper use.

    This helper makes the legacy API usable again without undermining the
    clean injection path with explicit SystemConfigs.
    """
    try:
        from process.llm_funcs.bootstrap import bootstrap

        bootstrap()
    except ImportError as exc:
        logger.debug("bootstrap not importable (standalone mode?): %s", exc)

    from config_hub.config_hub import HUB
    from process.llm_funcs.shared.models import SystemConfigs

    char_cfg = HUB.load_yaml_config("character_config.yaml", env_var="CHARACTER_CONFIG_PATH") or {}
    sys_cfg = HUB.load_yaml_config("llm_system_config.yaml", env_var="LLM_SYSTEM_CONFIG_PATH") or {}
    return SystemConfigs(
        char_config=char_cfg,
        system_config=sys_cfg,
        project_root=str(HUB.project_root),
    )


def get_ai_system(system_configs: Any | None = None) -> AISystem:
    if system_configs is None:
        system_configs = _load_default_system_configs()
    return _session.get(system_configs=system_configs)


def chat(user_input: str, *, system_configs: Any | None = None) -> str:
    """Legacy convenience wrapper for a single chat turn."""
    system = get_ai_system(system_configs=system_configs)
    return system.chat(user_input)


def close_ai_system() -> None:
    _session.close()


class AI_System:
    """Deprecated: use AISystem directly."""

    def __new__(cls, *args, **kwargs):
        if "configs" not in kwargs and not args:
            kwargs["configs"] = _load_default_system_configs()
        from process.llm_funcs.core.system import AISystem

        return AISystem(*args, **kwargs)


# ═══════════════════════════════════════════════════════════════════════
#  Turn processing
# ═══════════════════════════════════════════════════════════════════════


def _process_turn(system: AISystem, user_input: str) -> None:
    """Processes ONE turn (system.chat() + debug output)."""
    raw_response = system.chat(user_input)

    with _debug_lock:
        full_prompt = system._debug_state.get("last_prompt", "(not exposed)")
        api_request = system._debug_state.get("last_api_request")

    clean_text, expression = _extract_text_for_cli(raw_response)

    _print_turn(
        user_input=user_input,
        full_prompt=full_prompt,
        raw_response=raw_response,
        clean_text=clean_text,
        expression=expression,
        api_request=api_request,
    )


# ═══════════════════════════════════════════════════════════════════════
#  CLI entry point
# ═══════════════════════════════════════════════════════════════════════

if __name__ == "__main__":
    from process.llm_funcs.bootstrap import bootstrap

    bootstrap()

    from process.llm_funcs.shared.console import setup_console_logging

    setup_console_logging()

    from config_hub.config_hub import HUB
    from process.llm_funcs.shared.models import SystemConfigs

    # Load config for the CLI
    char_cfg = HUB.load_yaml_config("character_config.yaml", env_var="CHARACTER_CONFIG_PATH") or {}
    sys_cfg = HUB.load_yaml_config("llm_system_config.yaml", env_var="LLM_SYSTEM_CONFIG_PATH") or {}
    configs = SystemConfigs(char_config=char_cfg, system_config=sys_cfg, project_root=str(HUB.project_root))

    system = get_ai_system(system_configs=configs)
    print()
    print(BOLD_LINE)
    print("[init] Nova AI System  |  type 'exit' or 'quit' to stop")
    print(BOLD_LINE)

    # Keyboard input runs in a background thread and ends up in
    # a thread-safe queue, instead of blocking the main loop with
    # input().
    input_queue: queue.Queue[str] = queue.Queue()
    stop_input_thread = threading.Event()
    input_prompt_event = threading.Event()
    input_prompt_event.set()

    def _read_input_loop() -> None:
        while not stop_input_thread.is_set():
            try:
                input_prompt_event.wait()
                if stop_input_thread.is_set():
                    return
                input_prompt_event.clear()
                text = input("User > ")
            except EOFError:
                input_queue.put("exit")
                return
            input_queue.put(text)

    input_thread = threading.Thread(target=_read_input_loop, daemon=True, name="cli-input-reader")
    input_thread.start()

    consecutive_errors = 0
    try:
        while True:
            try:
                try:
                    user_input = input_queue.get(timeout=0.2).strip()
                except queue.Empty:
                    continue

                if not user_input:
                    continue
                if user_input.lower() in ("exit", "quit", "/exit"):
                    print("[info] Shutting down.")
                    break

                _process_turn(system, user_input)
                consecutive_errors = 0
                input_prompt_event.set()

            except KeyboardInterrupt:
                print("\n[info] Interrupted.")
                break
            except Exception as e:  # keep the prompt alive after a failed turn
                print(f"[error] {e}")
                logger.error("[cli] Turn failed: %s", e, exc_info=True)
                consecutive_errors += 1
                input_prompt_event.set()
                if consecutive_errors >= 5:
                    print("[error] Too many consecutive errors, shutting down.")
                    break
    finally:
        stop_input_thread.set()
        input_prompt_event.set()
        close_ai_system()

__all__ = ["AISystemSession", "AI_System", "chat", "close_ai_system", "get_ai_system"]
