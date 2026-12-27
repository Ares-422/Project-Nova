"""chat_server.config – Configuration schema and loading for the chat server.

Responsibilities:
- Path constants (AUDIO_PUBLIC_DIR) as the single source of truth.
- ChatServerConfig: typed schema with validated defaults.
- load_config(): loads configuration exclusively through the central ConfigHub.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from chat_server.exceptions import ConfigurationError
from config_hub.config_hub import HUB
from config_hub.main_chat import flatten_main_chat

__all__ = [
    "AUDIO_PUBLIC_DIR",
    "ChatServerConfig",
    "load_config",
]

logger = logging.getLogger(__name__)

# ── Path constants ─────────────────────────────────────────────────────────
# config.py lives under server/chat_server/config.py
# → parent       = server/chat_server/
# → parent.parent = server/
# → parent.parent.parent = <PROJECT_ROOT>/   (project root)
_MODULE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = _MODULE_DIR.parent.parent  # project root

# Audio that the VRM server (port 8000) serves directly (GET /audio/<name>.wav).
# Must be identical to the VRM server's AUDIO_DIR.
AUDIO_PUBLIC_DIR = PROJECT_ROOT / "audio"

# ── Configuration defaults ─────────────────────────────────────────────────
_DEFAULT_WAIFU_NAME = "Assistant"
_DEFAULT_VRM_EXPRESSION = "neutral"
_DEFAULT_VRM_SERVER_URL = HUB.get_service_url("vrm_server", default="http://127.0.0.1:8000")
_DEFAULT_TTS_SERVER_URL = HUB.get_service_url("chatterbox", default="http://127.0.0.1:8004")
_DEFAULT_WEBCAM_TIMEOUT_S = 10
_DEFAULT_IMG_TIMEOUT_S = 30
_DEFAULT_LLM_TIMEOUT_S = 30

SCENE_SUMMARY_MAX_LENGTH = 400
SCENE_SUMMARY_MAX_FIELDS = 6


class ChatServerConfig:
    """Typed configuration schema for the chat server.

    Acts as the single source of truth for all runtime parameters.
    Values are read from the internal dict on access and never cached,
    to allow later overrides (e.g. from tests).

    Args:
        config_dict: Raw configuration dict (from main_chat.yaml).
        waifu_name:  Name of the avatar (from character_config.yaml).
    """

    def __init__(self, config_dict: dict[str, Any], waifu_name: str) -> None:
        self._data = config_dict
        self.waifu_name = waifu_name

    def get(self, key: str, default: Any | None = None) -> Any:
        """Read a configuration value with an optional fallback.

        Args:
            key:     Key in the configuration dict.
            default: Return value if the key is missing.

        Returns:
            The stored value or ``default``.
        """
        return self._data.get(key, default)

    @property
    def webcam_timeout_seconds(self) -> int:
        """Timeout for webcam capture in seconds."""
        return self.get("webcam_timeout_seconds", _DEFAULT_WEBCAM_TIMEOUT_S)

    @property
    def image_analysis_timeout_seconds(self) -> int:
        """Timeout for image analysis in seconds."""
        return self.get("image_analysis_timeout_seconds", _DEFAULT_IMG_TIMEOUT_S)

    @property
    def llm_timeout_seconds(self) -> int | None:
        """Timeout for LLM requests in seconds; None disables the timeout."""
        val = self.get("llm_timeout_seconds", _DEFAULT_LLM_TIMEOUT_S)
        return val if val and val > 0 else None

    @property
    def tts_server_url(self) -> str | None:
        """URL of the TTS server; fallback from services_config.yaml."""
        return self.get("tts_server_url") or _DEFAULT_TTS_SERVER_URL

    @property
    def tts_language(self) -> str | None:
        """TTS language identifier, if the configured server uses it."""
        return self.get("tts_language")

    @property
    def lip_sync_enabled(self) -> bool:
        """Generate Rhubarb mouth cues for each reply (only if Rhubarb is installed)."""
        return bool(self.get("lip_sync_enabled", True))

    @property
    def lip_sync_timeout_seconds(self) -> float:
        """Upper limit for one Rhubarb run; after that the reply plays without cues."""
        return float(self.get("lip_sync_timeout_seconds", 15))

    @property
    def vrm_server_url(self) -> str:
        """Base URL of the VRM server (port 8000)."""
        return self.get("vrm_server_url") or _DEFAULT_VRM_SERVER_URL

    @property
    def vrm_default_expression(self) -> str:
        """Default expression when the LLM returns none."""
        return self.get("vrm_default_expression", _DEFAULT_VRM_EXPRESSION)

    @property
    def vrm_fallback_animation(self) -> str | None:
        """Fallback animation name; None disables the fallback."""
        return self.get("vrm_fallback_animation")

    @property
    def streaming_enabled(self) -> bool:
        """Streaming pipeline: LLM tokens are chunked by sentence and emitted
        immediately per sentence via TTS+VRM, instead of waiting for the
        complete response (see chat_server/streaming.py).

        Default False (opt-in). Downside: already spoken sentences cannot be
        taken back, so a later review of the full response is not possible.
        """
        return bool(self.get("streaming_enabled", False))


def load_config() -> ChatServerConfig:
    """Load the runtime configuration exclusively through the central ConfigHub.

    The bootstrap must have run before this call, since it adds PROJECT_ROOT
    to ``sys.path`` and thereby enables the ConfigHub import.

    Returns:
        A fully initialized :class:`ChatServerConfig`.

    Raises:
        ConfigurationError: If the ConfigHub is not importable or the
            YAML files are missing/invalid.
    """
    try:
        from config_hub.config_hub import HUB
    except ImportError as exc:
        raise ConfigurationError(
            f"ConfigHub not importable. Bootstrap must run before load_config(). Error: {exc}"
        ) from exc

    try:
        char_config = HUB.load_yaml_config("character_config.yaml", env_var="CHARACTER_CONFIG_PATH")

        mc = HUB.load_yaml_config("main_chat.yaml", env_var="MAIN_CHAT_CONFIG_PATH")
        if mc:
            char_config["main_chat"] = flatten_main_chat(mc)

        main_chat_dict = char_config.get("main_chat", {})
        waifu_name_val = char_config.get("waifu_name", _DEFAULT_WAIFU_NAME)

        logger.info(f"[config] Config loaded (waifu_name={waifu_name_val})")
        return ChatServerConfig(config_dict=main_chat_dict, waifu_name=waifu_name_val)

    except ConfigurationError:
        raise
    except Exception as exc:
        raise ConfigurationError(f"Error loading configuration via Hub: {exc}") from exc
