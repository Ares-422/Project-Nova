"""Readable console output for the chat server and the LLM module.

One line per event::

    14:02:11  •  startup   LLM system ready in 1.84s
    14:02:15  !  tags      No matching animation found for 'wave' - tag skipped.

Only the console is affected. Log files keep their detailed format, and records
logged with ``extra=FILE_ONLY`` (full API requests, raw responses) appear there
only, unless ``NOVA_LOG_FULL=1`` is set.

Environment:
    NOVA_LOG_LEVEL   console level (default INFO)
    NOVA_LOG_FULL    1 = also print the full dumps on the console
    NO_COLOR         any value disables colours
"""

from __future__ import annotations

import logging
import os
import re
import sys
import textwrap

FILE_ONLY = {"file_only": True}

_RESET = "\x1b[0m"
_DIM = "\x1b[2m"
_BOLD = "\x1b[1m"
_CYAN = "\x1b[36m"
_STYLES = {
    logging.DEBUG: ("·", _DIM),
    logging.INFO: ("•", _CYAN),
    logging.WARNING: ("!", "\x1b[33m"),
    logging.ERROR: ("✕", "\x1b[31m"),
    logging.CRITICAL: ("✕", "\x1b[1;31m"),
}
_TAG = re.compile(r"^\[([A-Za-z][\w\- ]{0,20})\]\s*")
_LONG_ID = re.compile(r"\b([0-9a-f]{8})[0-9a-f]{24}\b")
_LEVEL_TAGS = {"warn", "error", "info", "init"}  # say nothing the line does not
_NAMES = {
    "ai_system": "llm",
    "core": "chat",
    "uvicorn.error": "web",
    "uvicorn.access": "http",
    "__main__": "server",
}
_QUIET = ("httpx", "httpcore", "openai", "urllib3", "asyncio")
_UNREACHABLE = re.compile(r"HTTPConnectionPool\(host='([^']+)', port=(\d+)\).*", re.DOTALL)
# uvicorn's own start/stop chatter; "Uvicorn running on …" stays.
_LIFECYCLE = (
    "Started server process",
    "Waiting for application",
    "Application startup complete",
    "Application shutdown complete",
    "Finished server process",
)
_COLUMN = 9
_INDENT = " " * (8 + 2 + 1 + 2 + _COLUMN + 1)


def full_output() -> bool:
    return os.getenv("NOVA_LOG_FULL", "").strip().lower() in {"1", "true", "yes"}


def use_color(stream=None) -> bool:
    stream = stream or sys.stdout
    if os.getenv("NO_COLOR") is not None:
        return False
    if not getattr(stream, "isatty", lambda: False)():
        return False
    if os.name == "nt":
        os.system("")  # enables ANSI sequences in the Windows console
    return True


class ConsoleFormatter(logging.Formatter):
    def __init__(self, color: bool = False) -> None:
        super().__init__(datefmt="%H:%M:%S")
        self.color = color

    def _paint(self, text: str, style: str) -> str:
        return f"{style}{text}{_RESET}" if self.color else text

    def format(self, record: logging.LogRecord) -> str:
        message = record.getMessage()
        component = _NAMES.get(record.name) or _NAMES.get(record.name.rsplit(".", 1)[-1])
        component = component or record.name.rsplit(".", 1)[-1]
        # "[stream][tts] …" -> component "stream"; "[warn] …" -> tag dropped
        tag = _TAG.match(message)
        while tag:
            name = tag.group(1)
            message = message[tag.end() :]
            if name.lower() not in _LEVEL_TAGS:
                component = name
                break
            tag = _TAG.match(message)
        message = _LONG_ID.sub(r"\1", message)
        message = _UNREACHABLE.sub(r"no connection to \1:\2", message)

        if record.exc_info:
            message = f"{message}\n{self.formatException(record.exc_info)}"
        first, *rest = message.split("\n")
        symbol, style = _STYLES.get(record.levelno, _STYLES[logging.INFO])
        if record.levelno >= logging.WARNING:
            first = self._paint(first, style)
        line = (
            f"{self._paint(self.formatTime(record, self.datefmt), _DIM)}  "
            f"{self._paint(symbol, style)}  "
            f"{self._paint(component[:_COLUMN].ljust(_COLUMN), _BOLD)} {first}"
        )
        return "\n".join([line, *(f"{_INDENT}{part}" for part in rest)])


class ConsoleFilter(logging.Filter):
    """Keeps dumps, library chatter and successful status polls off the console."""

    def filter(self, record: logging.LogRecord) -> bool:
        if getattr(record, "file_only", False) and not full_output():
            return False
        if record.levelno >= logging.WARNING:
            return True
        if record.name.split(".")[0] in _QUIET or record.name.startswith("config_hub"):
            return False
        if record.name == "uvicorn.access":
            text = record.getMessage()
            # Successful calls need no line: /message is announced by the pipeline itself.
            if " 200" in text and any(path in text for path in ("/status", "/health", "/message")):
                return False
        if record.name == "uvicorn.error" and record.getMessage().startswith(_LIFECYCLE):
            return False
        return True


def console_handler(stream=None) -> logging.StreamHandler:
    stream = stream or sys.stdout
    handler = logging.StreamHandler(stream)
    handler.setFormatter(ConsoleFormatter(use_color(stream)))
    handler.addFilter(ConsoleFilter())
    handler.setLevel(os.getenv("NOVA_LOG_LEVEL", "INFO").strip().upper() or "INFO")
    return handler


def setup_console_logging(log_file: str | None = None) -> None:
    """Configure the root logger: compact console plus an optional detailed file."""
    handlers: list[logging.Handler] = [console_handler()]
    if log_file:
        file_handler = logging.FileHandler(log_file, encoding="utf-8", errors="replace")
        file_handler.setFormatter(logging.Formatter("%(asctime)s - %(name)s - %(levelname)s - %(message)s"))
        file_handler.setLevel(logging.INFO)
        handlers.append(file_handler)
    logging.basicConfig(level=logging.DEBUG, handlers=handlers, force=True)
    for name in _QUIET:
        logging.getLogger(name).setLevel(logging.WARNING)


def panel(title: str, rows: list[tuple[str, str]], width: int = 100) -> str:
    """A titled key/value block, printed as one multi-line log message."""
    pad = max((len(key) for key, _ in rows), default=0)
    lines = [title]
    for key, value in rows:
        wrapped = []
        for part in str(value).split("\n"):
            wrapped += textwrap.wrap(part, max(20, width - pad - 4)) or [""]
        lines.append(f"  {key.ljust(pad)}  {wrapped[0]}")
        lines += [f"  {' ' * pad}  {more}" for more in wrapped[1:]]
    return "\n".join(lines)
