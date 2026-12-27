"""Shared test fixtures.

The tests run without GPU, Ollama, TTS server, and audio hardware. Native
audio libraries (PortAudio/libsndfile) are replaced by stubs if they are
missing on the test machine - they are only needed when importing
``process.tts_func.tts_client``, never by the tested functions.
"""

from __future__ import annotations

import importlib
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]  # project root (contains server/, config_hub/, ...)
for p in (ROOT, ROOT / "server", ROOT / "server" / "process"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))


def _stub_if_unavailable(name: str) -> None:
    try:
        importlib.import_module(name)
    except (ImportError, OSError):
        sys.modules[name] = types.ModuleType(name)


for _mod in ("sounddevice", "soundfile"):
    _stub_if_unavailable(_mod)


@pytest.fixture(autouse=True)
def _no_api_key(monkeypatch):
    """Every test starts without an API key (and without .env reloading)."""
    monkeypatch.delenv("NOVA_API_KEY", raising=False)
    import config_hub.security as sec

    monkeypatch.setattr(sec, "_dotenv_loaded", True)


@pytest.fixture
def audio_dir(tmp_path, monkeypatch):
    """Redirects the chat-server-utils AUDIO_PUBLIC_DIR to a temp directory."""
    import chat_server.utils as utils

    monkeypatch.setattr(utils, "AUDIO_PUBLIC_DIR", tmp_path)
    return tmp_path
