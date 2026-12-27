"""
exceptions.py  –  Module-local exceptions for TTS (Chatterbox).

All exceptions in this module derive from NovaError,
to enable a clear error hierarchy and easy catching.
"""

from __future__ import annotations


class NovaError(Exception):
    """Base exception for the Nova project."""


class TTSError(NovaError):
    """Base exception for all TTS-related errors."""


class TTSConfigError(TTSError):
    """Error validating or providing the TTS configuration."""


class TTSConnectionError(TTSError):
    """Error connecting to the TTS server (network/timeout)."""


class TTSGenerationError(TTSError):
    """Error during audio generation by the backend."""


class TTSAudioNotFoundError(TTSError, FileNotFoundError):
    """Error when a referenced audio file is not found."""


__all__ = [
    "NovaError",
    "TTSError",
    "TTSConfigError",
    "TTSConnectionError",
    "TTSGenerationError",
    "TTSAudioNotFoundError",
]
