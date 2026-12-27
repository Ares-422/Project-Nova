"""
bootstrap.py – The only allowed sys.path entry point for llm_funcs
(relative to the project root; see cli/llm_scr.py for the additional
server-directory entry that script entry points must contribute themselves,
analogous to main_chat.py).

Import only from CLI/server entry points (cli/llm_scr.py, main_chat,
memory_system CLI). Modules do NOT import bootstrap themselves.

Refactoring note: earlier versions additionally added the llm_funcs
directory ITSELF (flat) to sys.path, so that internal modules could import
each other flatly (`from exceptions import ...`).
That is no longer necessary with the switch to real subpackages (core/, ai/, memory/, ...)
and relative imports (`from .exceptions import ...`) and
was removed, to have exactly one sys.path source for this project.
"""

from __future__ import annotations

import sys
from pathlib import Path

_BOOTSTRAPPED = False

# llm_funcs → process → server → project Nova
_LLM_FUNCS_DIR = Path(__file__).resolve().parent
_PROJECT_ROOT = _LLM_FUNCS_DIR.parents[2]

# ── load .env BEFORE any module reads os.environ ──
try:
    from dotenv import load_dotenv

    _env_file = _LLM_FUNCS_DIR / ".env"
    if _env_file.is_file():
        load_dotenv(_env_file, override=True)
except ImportError:
    pass


def bootstrap() -> Path:
    """
    Adds the project root to sys.path exactly once (so that
    project-global packages like `config_hub` are importable).

    Returns:
        Absolute path to the project root.
    """
    global _BOOTSTRAPPED
    path_str = str(_PROJECT_ROOT)
    if path_str not in sys.path:
        sys.path.insert(0, path_str)
    _BOOTSTRAPPED = True
    return _PROJECT_ROOT


def is_bootstrapped() -> bool:
    """Indicates whether bootstrap() has already been run."""
    return _BOOTSTRAPPED


def require_bootstrap() -> Path:
    """
    Ensures that bootstrap() has run.

    Raises:
        RuntimeError: If no entry point has called bootstrap().
    """
    if not _BOOTSTRAPPED:
        raise RuntimeError(
            "llm_funcs was not bootstrapped. "
            "Call bootstrap.bootstrap() in the entry point "
            "(cli/llm_scr.py, main_chat, python -m memory_system)."
        )
    return _PROJECT_ROOT
