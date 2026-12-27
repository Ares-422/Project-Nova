"""Batch transcription with faster-whisper."""

from __future__ import annotations

import gc
import logging
from pathlib import Path

from faster_whisper import WhisperModel

from ..config import TranscriberConfig
from ..exceptions import (
    TranscriptionError,
)
from . import LOGGER_NAME
from .constants import MAX_RECURSION_DEPTH

logger = logging.getLogger(LOGGER_NAME)


class WhisperTranscriber:
    """Whisper batch transcription with dynamic CPU/CUDA device management.

    Attributes:
        config: TranscriberConfig with Whisper parameters.
        is_cuda_available: Injected flag indicating whether CUDA is usable.
        model: faster_whisper.WhisperModel instance or None.
        current_device: Currently used device ('cpu' or 'cuda').
        current_compute_type: Currently used compute type.
    """

    def __init__(self, config: TranscriberConfig, is_cuda_available: bool = False) -> None:
        self.config = config
        self.is_cuda_available = is_cuda_available
        self.model: WhisperModel | None = None
        self.current_device: str | None = None
        self.current_compute_type: str | None = None
        self._initialize_model()

    def _get_optimal_device_settings(self, force_device: str | None = None) -> tuple[str, str]:
        if force_device:
            if force_device == "cuda" and not self.is_cuda_available:
                logger.warning("[asr] CUDA requested but not available, falling back to CPU")
                return "cpu", "float32"
            return ("cuda", "float16") if force_device == "cuda" else ("cpu", "float32")
        if self.is_cuda_available:
            return "cuda", "float16"
        return "cpu", "float32"

    def _initialize_model(self, force_device: str | None = None, depth: int = 0) -> None:
        if depth > MAX_RECURSION_DEPTH:
            raise TranscriptionError("[asr] Max recursion depth reached in _initialize_model fallback logic.")

        try:
            model_name = self.config.model_name
            device, compute_type = self._get_optimal_device_settings(force_device)

            if self.model and self.current_device == device and self.current_compute_type == compute_type:
                return

            if self.model:
                del self.model
                gc.collect()

            logger.info("[asr] Loading Whisper model %s on %s (%s)", model_name, device, compute_type)
            self.model = WhisperModel(
                model_name,
                device=device,
                compute_type=compute_type,
                device_index=0,
            )
            self.current_device = device
            self.current_compute_type = compute_type

        except Exception as exc:
            logger.error("[asr] Model initialization failed: %s", exc)
            if force_device != "cpu":
                logger.warning("[asr] Falling back to CPU due to initialization error.")
                self._initialize_model(force_device="cpu", depth=depth + 1)
            else:
                raise TranscriptionError(f"[asr] Model initialization failed on CPU: {exc}") from exc

    def switch_device(self, device: str) -> bool:
        """Switches the inference device at runtime.

        Args:
            device: Target device ('cpu' or 'cuda').

        Returns:
            True if the switch succeeded, False otherwise.
        """
        if device == "cuda" and not self.is_cuda_available:
            logger.error("[asr] CUDA is not available")
            return False
        try:
            self._initialize_model(force_device=device)
            return self.current_device == device
        except TranscriptionError as exc:
            logger.error("[asr] Device switch failed: %s", exc)
            return False

    def transcribe(self, audio_path: Path) -> str:
        """Transcribes an audio file (batch).

        Args:
            audio_path: Path to the WAV file.

        Returns:
            Transcribed text (empty if nothing was recognized).

        Raises:
            TranscriptionError: On errors during transcription.
        """
        if not audio_path.exists():
            raise TranscriptionError(f"[asr] Audio file not found: {audio_path}")
        if not self.model:
            raise TranscriptionError("[asr] Whisper model is not initialized")

        try:
            is_cuda = self.current_device == "cuda"
            beam_size = self.config.cuda_beam_size if is_cuda else self.config.cpu_beam_size
            segments, _ = self.model.transcribe(
                audio=str(audio_path),
                task="transcribe",
                language=self.config.language,
                beam_size=beam_size,
                vad_filter=self.config.vad_filter,
            )
            transcription = "".join(segment.text for segment in segments).strip()
            if is_cuda:
                import torch

                torch.cuda.empty_cache()
            gc.collect()
            return transcription
        except Exception as exc:
            raise TranscriptionError(f"[asr] Transcription failed: {exc}") from exc
