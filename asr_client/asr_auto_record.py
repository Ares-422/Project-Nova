"""
ASR module for audio recording and Whisper transcription.

Main components:
  - VoiceActivityRecorder: Audio source with RMS-based VAD and PTT mode.
  - WhisperTranscriber: Batch transcription with faster-whisper (CPU/CUDA).
  - ASRPipeline: Classic batch pipeline (record -> transcribe).
  - StreamingASRPipeline: Streaming pipeline with Silero VAD + whisper-streaming
    local agreement for low latency (~1s) and continuous output.

Error handling: All critical errors raise ASRError-derived exceptions.
Configuration is injected via dataclasses (enables better testability).
"""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

import psutil

from .config import ASRConfig
from .exceptions import (
    ASRError,
    AudioCaptureError,
    TranscriptionError,
)
from .recording.recorder import VoiceActivityRecorder
from .recording.streaming import StreamingASRPipeline
from .recording.transcriber import WhisperTranscriber

logger = logging.getLogger(__name__)

__all__ = [
    "VoiceActivityRecorder",
    "WhisperTranscriber",
    "ASRPipeline",
    "StreamingASRPipeline",
    "record_on_speech",
    "transcribe_audio",
]


class ASRPipeline:
    """Classic batch ASR pipeline: recording + transcription.

    Attributes:
        recorder: VoiceActivityRecorder for audio capture.
        transcriber: WhisperTranscriber for transcription.
    """

    def __init__(self, recorder: VoiceActivityRecorder, transcriber: WhisperTranscriber) -> None:
        self.recorder = recorder
        self.transcriber = transcriber
        self._last_process_time_s: float = 0.0

    def process_speech(
        self,
        output_file: Path,
        mode: str = "speech",
        device: int | str | None = None,
    ) -> tuple[Path, str, float]:
        """Runs recording and transcription.

        Args:
            output_file: Target path for the audio file.
            mode: 'speech' for VAD, 'ptt' for push-to-talk.
            device: Audio device.

        Returns:
            Tuple of (path, transcription, duration_in_seconds).

        Raises:
            AudioCaptureError: On recording or transcription errors.
        """
        start_time_s = time.perf_counter()
        try:
            if mode == "ptt":
                audio_file = self.recorder.record_push_to_talk(output_file=output_file, device=device)
            else:
                audio_file = self.recorder.record_on_speech(output_file=output_file, device=device)
            transcription = self.transcriber.transcribe(audio_file)
            processing_time_s = time.perf_counter() - start_time_s
            self._last_process_time_s = processing_time_s
            return audio_file, transcription, processing_time_s
        except ASRError:
            raise
        except Exception as exc:
            raise AudioCaptureError(f"[asr] ASR processing failed: {exc}") from exc

    def get_performance_stats(self) -> dict[str, Any]:
        """Returns runtime metrics.

        Returns:
            Dict with last_process_time_s, is_model_loaded, memory_usage_mb,
            current_device.
        """
        return {
            "last_process_time_s": self._last_process_time_s,
            "is_model_loaded": self.transcriber.model is not None,
            "memory_usage_mb": psutil.Process().memory_info().rss / 1024 / 1024,
            "current_device": self.transcriber.current_device,
        }


def record_on_speech(
    output_file: str | Path,
    config: ASRConfig | None = None,
    device: int | str | None = None,
) -> Path:
    """Wrapper function for recording with default config values.

    Args:
        output_file: Path to the output file.
        config: Injected ASRConfig or None (creates a new one).
        device: Audio device (None = auto).

    Returns:
        Path to the recorded WAV file.

    Raises:
        DeviceNotFoundError: If no input device is available.
        AudioCaptureError: On critical audio errors.
    """
    if config is None:
        config = ASRConfig()
    recorder = VoiceActivityRecorder(config.get_recorder_config())
    return recorder.record_on_speech(output_file=Path(output_file), device=device)


def transcribe_audio(model: Any, audio_path: str | Path, **kwargs: Any) -> str:
    """Transcribes an audio file with a Whisper model.

    Args:
        model: faster_whisper.WhisperModel instance.
        audio_path: Path to the WAV file.
        **kwargs: Whisper parameters (beam_size, language, vad_filter, initial_prompt).

    Returns:
        Transcribed text.

    Raises:
        TranscriptionError: On critical Whisper errors.
    """
    path = Path(audio_path)
    if not path.exists():
        raise TranscriptionError(f"[asr] Audio file not found: {path}")
    try:
        segments, _ = model.transcribe(
            audio=str(path),
            beam_size=kwargs.get("beam_size", 5),
            language=kwargs.get("language", "en"),
            vad_filter=kwargs.get("vad_filter", True),
            initial_prompt=kwargs.get("initial_prompt"),
        )
        return "".join(segment.text for segment in segments).strip()
    except Exception as exc:
        raise TranscriptionError(f"[asr] Transcription failed: {exc}") from exc
