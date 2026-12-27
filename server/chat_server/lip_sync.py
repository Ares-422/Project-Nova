"""Lip-sync cues for one synthesized reply, according to the chat server settings."""

from __future__ import annotations

from pathlib import Path

from process.tts_func.lip_sync_cues import generate_lip_sync_cues, rhubarb_available

from .config import ChatServerConfig


def lip_sync_cues_for(audio_path: Path, text: str, config: ChatServerConfig) -> list[dict]:
    """Return Rhubarb cues, or [] if disabled, not installed or failed."""
    if not config.lip_sync_enabled or not rhubarb_available():
        return []
    return generate_lip_sync_cues(
        audio_path,
        text,
        text_lang=config.tts_language or "en",
        timeout_s=config.lip_sync_timeout_seconds,
    )
