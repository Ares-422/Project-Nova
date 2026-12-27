"""
ASR-specific exceptions.

All errors in the ASR module derive from NovaError.
"""


class NovaError(Exception):
    """Base exception for all Nova errors."""

    pass


class ASRError(NovaError):
    """Base exception for ASR errors."""

    pass


class DeviceNotFoundError(ASRError):
    """No input device found."""

    pass


class InvalidSamplerateError(ASRError):
    """Sample rate is not supported by the device or Whisper."""

    pass


class AudioCaptureError(ASRError):
    """Error during audio capture."""

    pass


class TranscriptionError(ASRError):
    """Error during transcription with Whisper."""

    pass


class ConfigurationError(ASRError):
    """Invalid ASR configuration."""

    pass
