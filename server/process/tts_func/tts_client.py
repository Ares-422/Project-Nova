"""TTS-API-Client and audio playback for AudioCPP and Chatterbox."""

import logging
import math
import re
import time
from dataclasses import dataclass, field
from pathlib import Path

import requests
import sounddevice as sd
import soundfile as sf

from config_hub.config_hub import HUB
from process.llm_funcs.shared.output_tags import WORD_TAG_RE

from .exceptions import (
    TTSAudioNotFoundError,
    TTSConfigError,
    TTSConnectionError,
    TTSError,
    TTSGenerationError,
)
from .tts_directions import apply_emotion_direction

logger = logging.getLogger(__name__)

__all__ = [
    "TTSConfig",
    "compute_wav_duration_s",
    "play_audio_blocking",
    "check_tts_server_health",
    "apply_output_gain",
    "generate_tts_audio",
]

# Constants with units and explanatory names
DEFAULT_HEALTH_TIMEOUT_S = 2.0
DEFAULT_STREAM_CHUNK_BYTES = 8192
DEFAULT_MAX_RETRIES = 0
DEFAULT_RETRY_DELAY_S = 1.0
_CHATTERBOX_NATIVE_TAGS = frozenset(
    {
        "laugh",
        "chuckle",
        "sigh",
        "gasp",
        "cough",
        "clear throat",
        "sniff",
        "groan",
        "shush",
    }
)
_BRACKETED_CUE_RE = re.compile(r"\[[^\[\]\n]{1,80}\]")
_WHITESPACE_RE = re.compile(r"\s+")
_MAX_AUDIO_PEAK = 0.98


@dataclass
class TTSConfig:
    """Configuration schema for the TTS client (single source of truth).

    Fully validated at startup. Missing or invalid values raise
    TTSConfigError (fail fast, fail loud).

    Attributes:
        server_url: Base URL of the local TTS server.
        ref_audio_path: Local path to the voice-cloning reference file.
        prompt_text: Verbatim transcript of the reference file.
        prompt_lang: Compatibility field for servers with a reference transcript.
        text_lang: Output language for servers that expect a language tag.
        model: Model name of the configured TTS server.
        api_format: API payload format ("audiocpp" or "chatterbox").
        output_gain_db: Gain of the saved WAV output in dB.
        emotion_directions: If True, the LLM's emotion is prepended as a
            Drama-3 direction cue ("[warm and cheerful] ...").
        top_k: Sampling parameter for Fish Audio Drama 3.
        default_output_path: Default path for generated WAV files.
        stream_chunk_size: Chunk size in bytes for streaming responses.
        max_retries: Maximum number of connection attempts on ConnectionError.
        retry_delay_s: Wait time in seconds between retries.
        health_check_timeout_s: Timeout in seconds for health checks.
    """

    server_url: str = field(
        default_factory=lambda: HUB.get_service_url("audiocpp", default="http://127.0.0.1:8081")
    )
    ref_audio_path: Path = field(default_factory=Path)
    prompt_text: str = ""
    prompt_lang: str = "en"
    text_lang: str = "en"
    model: str = "drama-3"
    api_format: str = "audiocpp"
    output_gain_db: float = 0.0
    emotion_directions: bool = True
    top_k: int = 4097
    default_output_path: Path = Path("output.wav")
    stream_chunk_size: int = DEFAULT_STREAM_CHUNK_BYTES
    max_retries: int = DEFAULT_MAX_RETRIES
    retry_delay_s: float = DEFAULT_RETRY_DELAY_S
    health_check_timeout_s: float = DEFAULT_HEALTH_TIMEOUT_S

    def __post_init__(self):
        """Validate the configuration at initialization (fail fast)."""
        self.server_url = self.server_url.rstrip("/")
        self.ref_audio_path = Path(self.ref_audio_path).resolve()
        self.default_output_path = Path(self.default_output_path)

        if not self.server_url.startswith("http"):
            raise TTSConfigError(f"Invalid server_url: {self.server_url}")
        if not self.model.strip():
            raise TTSConfigError("model must not be empty")
        if self.api_format not in {"audiocpp", "chatterbox"}:
            raise TTSConfigError(f"Unsupported TTS API format: {self.api_format}")
        if not math.isfinite(self.output_gain_db) or not 0.0 <= self.output_gain_db <= 12.0:
            raise TTSConfigError(f"output_gain_db must be between 0 and 12: {self.output_gain_db}")
        if self.top_k <= 0:
            raise TTSConfigError(f"top_k must be positive: {self.top_k}")

        # FAIL FAST: an empty path or "." is invalid
        if not self.ref_audio_path or str(self.ref_audio_path) == str(Path(".").resolve()):
            raise TTSConfigError("ref_audio_path must be explicitly specified and cannot be empty or '.'")

        # FAIL FAST: the file must exist locally
        if not self.ref_audio_path.exists():
            raise TTSConfigError(f"ref_audio_path does not exist: {self.ref_audio_path}")

        if self.max_retries < 0:
            raise TTSConfigError(f"max_retries cannot be negative: {self.max_retries}")
        if self.stream_chunk_size <= 0:
            raise TTSConfigError(f"stream_chunk_size must be positive: {self.stream_chunk_size}")


def compute_wav_duration_s(path: Path) -> float:
    """Compute the duration of a WAV file in seconds.

    Args:
        path: Path to the WAV file.

    Returns:
        Duration of the audio file in seconds.

    Raises:
        TTSAudioNotFoundError: If the file does not exist.
        TTSError: On errors while reading the file.
    """
    if not path.exists():
        raise TTSAudioNotFoundError(f"Audio file not found: {path}")

    try:
        with sf.SoundFile(str(path)) as audio_file:
            duration_s = len(audio_file) / audio_file.samplerate
            logger.debug("[tts] Computed duration for %s: %.2f s", path.name, duration_s)
            return duration_s
    except Exception as exc:
        logger.error("[tts] Failed to read audio file %s: %s", path, exc, exc_info=True)
        raise TTSError(f"Failed to compute duration for {path}") from exc


def play_audio_blocking(path: Path) -> None:
    """Play a WAV file locally and synchronously (blocks until the end).

    Args:
        path: Path to the WAV file.

    Raises:
        TTSAudioNotFoundError: If the file does not exist.
        TTSError: On errors during playback.
    """
    if not path.exists():
        raise TTSAudioNotFoundError(f"Cannot play, audio file not found: {path}")

    try:
        data, samplerate = sf.read(str(path))
        logger.info("[tts] Playing audio: %s (sample rate: %d Hz)", path.name, samplerate)
        sd.play(data, samplerate)
        sd.wait()
    except Exception as exc:
        logger.error("[tts] Error during audio playback of %s: %s", path, exc, exc_info=True)
        raise TTSError(f"Audio playback failed for {path}") from exc


def check_tts_server_health(config: TTSConfig) -> bool:
    """Check whether the configured TTS server is reachable.

    Args:
        config: The TTS configuration.

    Returns:
        True if the server is reachable, otherwise False.
    """
    health_url = (
        f"{config.server_url}/api/model-info"
        if config.api_format == "chatterbox"
        else f"{config.server_url}/health"
    )
    try:
        response = requests.get(health_url, timeout=config.health_check_timeout_s)
        is_healthy = response.status_code == 200
        if is_healthy and config.api_format == "chatterbox":
            is_healthy = response.json().get("loaded") is True
        if is_healthy:
            logger.info("[tts_health] Server at %s is healthy.", config.server_url)
        else:
            logger.warning(
                "[tts_health] Server at %s is not ready (status %d)",
                config.server_url,
                response.status_code,
            )
        return is_healthy
    except requests.exceptions.RequestException as exc:
        logger.warning(
            "[tts_health] TTS server at %s not reachable: %s",
            config.server_url,
            exc,
        )
        return False


def apply_output_gain(path: Path, gain_db: float) -> None:
    """Amplify a WAV file and limit the peak level without clipping."""
    if gain_db == 0:
        return

    try:
        info = sf.info(str(path))
        audio, sample_rate = sf.read(str(path), dtype="float32", always_2d=True)
        audio *= 10 ** (gain_db / 20)
        peak = float(abs(audio).max())
        if peak > _MAX_AUDIO_PEAK:
            audio *= _MAX_AUDIO_PEAK / peak
        sf.write(str(path), audio, sample_rate, subtype=info.subtype)
    except (OSError, RuntimeError, ValueError) as exc:
        logger.error("[tts] Failed to apply output gain to %s: %s", path, exc, exc_info=True)
        raise TTSError(f"Failed to apply output gain to {path}") from exc


def generate_tts_audio(
    in_text: str,
    output_wav_path: Path | None = None,
    *,
    config: TTSConfig,
    text_lang_override: str | None = None,
    emotion: str | None = None,
    emotion_intensity: float | None = None,
) -> Path:
    """Generate audio via the TTS server's OpenAI-compatible endpoint.

    Args:
        in_text: The text to synthesize. AudioCPP can include Drama-3 cues;
                 Chatterbox filters out unsupported cues.
        output_wav_path: Target path for the WAV file. If None, the default
                         from the config is used.
        config: The TTS configuration (injected).
        text_lang_override: Optional language override.
        emotion: Emotion from the LLM (happy, sad, ...). If
                 config.emotion_directions is set, it is prepended as a
                 direction cue unless the text already starts with its own.
        emotion_intensity: Emotion intensity, 0.1-1.0.

    Returns:
        The path of the successfully saved WAV file.

    Raises:
        TTSConnectionError: If the server is unreachable after max_retries.
        TTSGenerationError: On HTTP errors (4xx, 5xx) from the server.
        TTSError: On unexpected errors.
    """
    target_path = Path(output_wav_path or config.default_output_path)
    input_text = (
        apply_emotion_direction(in_text, emotion, emotion_intensity) if config.emotion_directions else in_text
    )

    if config.api_format == "chatterbox":
        input_text = WORD_TAG_RE.sub("", input_text)
        input_text = _BRACKETED_CUE_RE.sub(
            lambda match: (
                match.group(0) if match.group(0)[1:-1].strip().lower() in _CHATTERBOX_NATIVE_TAGS else ""
            ),
            input_text,
        )
        input_text = _WHITESPACE_RE.sub(" ", input_text).strip()
        if not input_text:
            raise TTSGenerationError("No speakable text remains after filtering TTS cues")

        payload = {
            "model": config.model,
            "input": input_text,
            "voice": config.ref_audio_path.name,
            "response_format": "wav",
            "language": text_lang_override or config.text_lang,
        }
    else:
        payload = {
            "model": config.model,
            "input": input_text,
            "voice_ref": str(config.ref_audio_path),
            "options": {
                "reference_text": config.prompt_text,
                "top_k": config.top_k,
            },
        }

    tts_endpoint = f"{config.server_url}/v1/audio/speech"
    logger.info(
        "[tts_gen] Requesting audio generation. Text length: %d, Model: %s, API: %s, Target: %s",
        len(input_text),
        config.model,
        config.api_format,
        target_path.name,
    )
    logger.debug("[tts_gen] Input: %r", input_text)

    attempt = 0
    while True:
        try:
            response = requests.post(
                tts_endpoint,
                json=payload,
                stream=True,
                timeout=(10.0, 600.0),
            )
            response.raise_for_status()  # Raises HTTPError on 4xx/5xx

            with open(target_path, "wb") as f:
                for chunk in response.iter_content(chunk_size=config.stream_chunk_size):
                    if chunk:
                        f.write(chunk)

            if target_path.stat().st_size == 0:
                raise TTSGenerationError("TTS server returned an empty audio response")

            apply_output_gain(target_path, config.output_gain_db)
            logger.info("[tts_gen] Audio successfully saved to %s", target_path)
            return target_path

        except requests.exceptions.ChunkedEncodingError as exc:
            if attempt < config.max_retries:
                attempt += 1
                logger.warning(
                    "[tts_gen] Chunked encoding error (Attempt %d/%d). Retrying in %.1f s...",
                    attempt,
                    config.max_retries + 1,
                    config.retry_delay_s,
                )
                time.sleep(config.retry_delay_s)
                continue
            logger.error("[tts_gen] Chunked encoding failed after retries.")
            raise TTSGenerationError("TTS server response ended prematurely") from exc

        except requests.exceptions.HTTPError as exc:
            # repr() prevents UnicodeEncodeError on Windows consoles with special characters
            safe_error_text = repr(exc.response.text[:200])
            logger.error(
                "[tts_gen] Server returned HTTP error %d: %s",
                exc.response.status_code,
                safe_error_text,
                exc_info=True,
            )
            raise TTSGenerationError(f"TTS Server HTTP Error: {exc}") from exc

        except requests.exceptions.ConnectionError as exc:
            if attempt < config.max_retries:
                attempt += 1
                logger.warning(
                    "[tts_gen] Connection failed (Attempt %d/%d). Retrying in %.1f s...",
                    attempt,
                    config.max_retries + 1,
                    config.retry_delay_s,
                )
                time.sleep(config.retry_delay_s)
            else:
                logger.error(
                    "[tts_gen] Max retries reached. TTS Server unreachable (is audiocpp_server.exe running?)."
                )
                raise TTSConnectionError(
                    f"TTS Server unreachable after {config.max_retries} retries: {exc}"
                ) from exc

        except Exception as exc:
            logger.error("[tts_gen] Unexpected error during generation: %s", exc, exc_info=True)
            raise TTSError("Unexpected error during audio generation") from exc
