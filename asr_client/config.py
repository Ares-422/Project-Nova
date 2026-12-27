from __future__ import annotations

"""
Configuration schemas and management for the ASR module.

Main responsibilities:
  - Definition of all configuration dataclasses (single source of truth).
  - Loading and validating the configuration via the ConfigHub.
  - Providing type-safe config objects for all ASR components.
"""

import logging
from dataclasses import dataclass
from typing import Any

from config_hub.config_hub import HUB

from .exceptions import ConfigurationError

logger = logging.getLogger(__name__)

__all__ = [
    "RecorderConfig",
    "TranscriberConfig",
    "StreamingConfig",
    "ASRConfig",
    "load_asr_config",
    "validate_asr_config",
    "DEFAULT_ASR_CONFIG",
]

ASR_CONFIG_FILENAME = "asr_config.yaml"
CHARACTER_CONFIG_FILENAME = "character_config.yaml"

VALID_SAMPLERATES = {8000, 16000, 22050, 44100, 48000}
VALID_MODES = {"speech", "ptt", "streaming"}

# --- Single source of truth for defaults ---
DEFAULT_ASR_CONFIG: dict[str, Any] = {
    "samplerate": 16000,
    "channels": 1,
    "silence_threshold": 0.015,
    "silence_duration": 0.8,
    "wait_for_speech_timeout": 20.0,
    "max_duration": 120.0,
    "chunk_size": 2048,
    "audio_dtype": "float32",
    "model_name": "base.en",
    "compute_type": "float32",
    "language": "en",
    "cpu_beam_size": 1,
    "cuda_beam_size": 5,
    "vad_filter": True,
    "chat_server_url": HUB.get_service_url("main_chat", default="http://127.0.0.1:9000"),
    "output_file": "conversation.wav",
    "mode": "speech",
    # Streaming-specific defaults
    "streaming_min_chunk_duration_s": 1.0,
    "streaming_buffer_trim_s": 15.0,
    "streaming_log_partial": False,
}


@dataclass
class RecorderConfig:
    """Configuration schema for the VoiceActivityRecorder.

    Attributes:
        samplerate_hz: Sample rate in Hz.
        channels: Number of audio channels (1=mono, 2=stereo).
        silence_threshold: RMS threshold for speech detection (0.0-1.0).
        silence_duration_s: Duration of silence in seconds before recording stops.
        max_duration_s: Maximum recording duration in seconds.
        wait_for_speech_timeout_s: Timeout in seconds while waiting for speech to start.
        chunk_size: Audio block size for the callback.
        audio_dtype: NumPy dtype for audio (e.g. 'float32').
    """

    samplerate_hz: int = 16000
    channels: int = 1
    silence_threshold: float = 0.015
    silence_duration_s: float = 0.8
    max_duration_s: float = 120.0
    wait_for_speech_timeout_s: float = 20.0
    chunk_size: int = 2048
    audio_dtype: str = "float32"


@dataclass
class TranscriberConfig:
    """Configuration schema for the WhisperTranscriber.

    Attributes:
        model_name: Name or path of the Whisper model.
        compute_type: Compute type (e.g. 'float16', 'int8').
        language: Language code for transcription (e.g. 'en', 'de').
        cpu_beam_size: Beam size for CPU inference.
        cuda_beam_size: Beam size for CUDA inference.
        vad_filter: Enable the voice activity detection filter.
    """

    model_name: str = "base.en"
    compute_type: str = "float32"
    language: str = "en"
    cpu_beam_size: int = 1
    cuda_beam_size: int = 5
    vad_filter: bool = True


@dataclass
class StreamingConfig:
    """Configuration schema for the StreamingASRPipeline.

    Combines Silero VAD (segmentation) with whisper-streaming
    (local-agreement-based partial transcription).

    Attributes:
        min_chunk_duration_s: Minimum chunk length in seconds passed to
            OnlineASRProcessor. Smaller values = lower latency, but more
            CPU load and potentially worse accuracy.
        buffer_trim_s: Maximum length of the internal audio buffer in seconds.
            Older data is discarded to limit memory use and latency.
        log_partial: Whether unconfirmed (partial) hypotheses are logged.
            Useful for debugging, but increases log volume considerably.
    """

    min_chunk_duration_s: float = 1.0
    buffer_trim_s: float = 15.0
    log_partial: bool = False


def validate_asr_config(config: dict[str, Any]) -> None:
    """Validates the ASR configuration for valid values.

    Args:
        config: Configuration dict (typically the effective config).

    Raises:
        ConfigurationError: On invalid configuration values.
    """
    samplerate = config.get("samplerate", DEFAULT_ASR_CONFIG["samplerate"])
    if samplerate not in VALID_SAMPLERATES:
        raise ConfigurationError(f"Invalid samplerate {samplerate}. Must be one of {VALID_SAMPLERATES}")

    channels = config.get("channels", DEFAULT_ASR_CONFIG["channels"])
    if channels not in (1, 2):
        raise ConfigurationError(f"Invalid channels {channels}. Must be 1 or 2")

    silence_threshold = config.get("silence_threshold", DEFAULT_ASR_CONFIG["silence_threshold"])
    if not (0.0 <= silence_threshold <= 1.0):
        raise ConfigurationError(
            f"Invalid silence_threshold {silence_threshold}. Must be between 0.0 and 1.0"
        )

    silence_duration = config.get("silence_duration", DEFAULT_ASR_CONFIG["silence_duration"])
    if silence_duration <= 0:
        raise ConfigurationError(f"Invalid silence_duration {silence_duration}. Must be positive")

    wait_for_speech_timeout = config.get(
        "wait_for_speech_timeout", DEFAULT_ASR_CONFIG["wait_for_speech_timeout"]
    )
    if wait_for_speech_timeout <= 0:
        raise ConfigurationError(
            f"Invalid wait_for_speech_timeout {wait_for_speech_timeout}. Must be positive"
        )

    cpu_beam_size = config.get("cpu_beam_size", DEFAULT_ASR_CONFIG["cpu_beam_size"])
    if cpu_beam_size <= 0:
        raise ConfigurationError(f"Invalid cpu_beam_size {cpu_beam_size}. Must be positive")

    mode = config.get("mode", DEFAULT_ASR_CONFIG["mode"])
    if mode not in VALID_MODES:
        raise ConfigurationError(f"Invalid mode '{mode}'. Must be one of {VALID_MODES}")

    min_chunk = config.get(
        "streaming_min_chunk_duration_s",
        DEFAULT_ASR_CONFIG["streaming_min_chunk_duration_s"],
    )
    if min_chunk <= 0:
        raise ConfigurationError(f"Invalid streaming_min_chunk_duration_s {min_chunk}. Must be positive")

    buffer_trim = config.get("streaming_buffer_trim_s", DEFAULT_ASR_CONFIG["streaming_buffer_trim_s"])
    if buffer_trim <= 0:
        raise ConfigurationError(f"Invalid streaming_buffer_trim_s {buffer_trim}. Must be positive")


class ASRConfig:
    """Central ASR configuration via the ConfigHub.

    Loads primarily from the ConfigHub. On errors or missing keys,
    falls back to DEFAULT_ASR_CONFIG and logs this explicitly.

    Args:
        override_path: Optional path to asr_config.yaml for tests.
    """

    def __init__(self, override_path: str | None = None) -> None:
        loaded_cfg = HUB.load_yaml_config(
            ASR_CONFIG_FILENAME,
            env_var="ASR_CONFIG_PATH",
            override_path=override_path,
        )

        if not loaded_cfg:
            logger.warning(
                "[asr] ConfigHub returned empty config. Falling back completely to internal defaults."
            )
            self._asr_config: dict[str, Any] = {}
        else:
            logger.info("[asr] Configuration successfully loaded from ConfigHub.")
            self._asr_config = loaded_cfg

        self._character_config: dict[str, Any] = (
            HUB.load_yaml_config(
                CHARACTER_CONFIG_FILENAME,
                env_var="CHARACTER_CONFIG_PATH",
            )
            or {}
        )

        self._log_missing_defaults()
        validate_asr_config(self.effective_config)

    def _log_missing_defaults(self) -> None:
        """Checks for missing keys and logs that defaults are used."""
        missing_keys = [k for k in DEFAULT_ASR_CONFIG if k not in self._asr_config]
        if missing_keys:
            logger.warning(
                "[asr] Missing keys in loaded config: %s. Using defaults for these keys.",
                missing_keys,
            )

    @property
    def effective_config(self) -> dict[str, Any]:
        """Returns the merged configuration (YAML overrides defaults)."""
        return {**DEFAULT_ASR_CONFIG, **self._asr_config}

    def get(self, key: str, default: Any | None = None, from_character: bool = False) -> Any:
        """Reads a configuration value.

        Args:
            key: Key in the configuration dict.
            default: Fallback value for unknown keys (only outside DEFAULT_ASR_CONFIG).
            from_character: If True, reads from character_config.

        Returns:
            Configuration value or default.
        """
        config = self._character_config if from_character else self.effective_config
        return config.get(key, default)

    def get_recorder_config(self) -> RecorderConfig:
        """Builds the RecorderConfig from the effective configuration."""
        cfg = self.effective_config
        return RecorderConfig(
            samplerate_hz=int(cfg["samplerate"]),
            channels=int(cfg["channels"]),
            silence_threshold=float(cfg["silence_threshold"]),
            silence_duration_s=float(cfg["silence_duration"]),
            max_duration_s=float(cfg["max_duration"]),
            wait_for_speech_timeout_s=float(cfg["wait_for_speech_timeout"]),
            chunk_size=int(cfg["chunk_size"]),
            audio_dtype=str(cfg["audio_dtype"]),
        )

    def get_transcriber_config(self) -> TranscriberConfig:
        """Builds the TranscriberConfig from the effective configuration."""
        cfg = self.effective_config
        return TranscriberConfig(
            model_name=str(cfg["model_name"]),
            compute_type=str(cfg["compute_type"]),
            language=str(cfg["language"]),
            cpu_beam_size=int(cfg["cpu_beam_size"]),
            cuda_beam_size=int(cfg["cuda_beam_size"]),
            vad_filter=bool(cfg["vad_filter"]),
        )

    def get_streaming_config(self) -> StreamingConfig:
        """Builds the StreamingConfig from the effective configuration."""
        cfg = self.effective_config
        return StreamingConfig(
            min_chunk_duration_s=float(cfg["streaming_min_chunk_duration_s"]),
            buffer_trim_s=float(cfg["streaming_buffer_trim_s"]),
            log_partial=bool(cfg["streaming_log_partial"]),
        )


def load_asr_config(override_path: str | None = None) -> dict[str, Any]:
    """Loads the ASR configuration and returns the effective dictionary.

    Args:
        override_path: Optional path to asr_config.yaml for tests.

    Returns:
        Effective configuration dict (defaults + YAML overrides).
    """
    return ASRConfig(override_path=override_path).effective_config
