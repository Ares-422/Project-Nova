"""Low-latency streaming transcription."""

from __future__ import annotations

import logging
import queue
import threading
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

import numpy as np
from faster_whisper import WhisperModel

from ..config import StreamingConfig, TranscriberConfig
from ..exceptions import (
    ASRError,
    AudioCaptureError,
    DeviceNotFoundError,
    TranscriptionError,
)
from . import LOGGER_NAME
from .constants import AUDIO_QUEUE_MAXSIZE

if TYPE_CHECKING:
    from .recorder import VoiceActivityRecorder


logger = logging.getLogger(LOGGER_NAME)


class StreamingASRPipeline:
    """Streaming ASR pipeline with Silero VAD + whisper-streaming local agreement.

    Combines two mechanisms for low latency:
      1. Silero VAD (via whisper-streaming / OnlineASRProcessor): detects
         speech segments at frame level (~30ms), avoids waiting long
         for RMS silence.
      2. Local agreement (whisper-streaming): Text is only output as "confirmed"
         once two consecutive Whisper hypotheses agree at the beginning.
         Prevents hallucinations on short chunks and allows output while
         the speaker is still talking.

    Pipeline flow:
        Microphone -> VoiceActivityRecorder.stream_chunks() [producer thread]
                 -> audio queue
                 -> _process_loop() [consumer thread]
                     -> OnlineASRProcessor (Silero VAD + Whisper)
                     -> on_text_callback(confirmed_text)

    Thread safety: start()/stop() are thread-safe. on_text_callback is called
    from the consumer thread - the callback itself must be thread-safe.

    Args:
        recorder: VoiceActivityRecorder as the audio source.
        transcriber_config: TranscriberConfig for Whisper model parameters.
        streaming_config: StreamingConfig for latency/buffer parameters.
        is_cuda_available: Whether CUDA is usable for Whisper.
        on_text_callback: Called with (confirmed_text: str) as soon as
            text is confirmed. Must not block.
    """

    def __init__(
        self,
        recorder: VoiceActivityRecorder,
        transcriber_config: TranscriberConfig,
        streaming_config: StreamingConfig,
        is_cuda_available: bool,
        on_text_callback: Callable[[str], None],
    ) -> None:
        self._recorder = recorder
        self._transcriber_config = transcriber_config
        self._streaming_config = streaming_config
        self._is_cuda_available = is_cuda_available
        self._on_text_callback = on_text_callback

        self._chunk_queue: queue.Queue[np.ndarray | None] = queue.Queue(maxsize=AUDIO_QUEUE_MAXSIZE)
        self._stop_event = threading.Event()
        self._producer_thread: threading.Thread | None = None
        self._consumer_thread: threading.Thread | None = None
        self._is_running = False
        self._lock = threading.Lock()

        self._online_asr: Any = None  # OnlineASRProcessor, lazy-init in _consumer

    def _build_online_asr(self) -> Any:
        """Initializes OnlineASRProcessor from whisper_streaming.

        Raises:
            TranscriptionError: If whisper_streaming cannot be imported
                or initialization fails.
        """
        try:
            from .whisper_streaming.whisper_online import (
                FasterWhisperASR,
                OnlineASRProcessor,
            )
        except ImportError as exc:
            raise TranscriptionError(
                "[asr] whisper_streaming not available. "
                "Make sure whisper_streaming is included in the package: "
                f"{exc}"
            ) from exc

        cfg = self._transcriber_config
        device = "cuda" if self._is_cuda_available else "cpu"
        compute_type = "float16" if self._is_cuda_available else "float32"

        logger.info(
            "[asr][streaming] Initializing FasterWhisperASR model=%s device=%s compute=%s",
            cfg.model_name,
            device,
            compute_type,
        )

        # ctranslate2 has its own CUDA detection path that runs independently of
        # torch. We set the device explicitly via an environment variable before
        # any ctranslate2 objects are instantiated, so that no internal
        # fallback to CUDA happens when the driver is incompatible.
        import os

        if not self._is_cuda_available:
            os.environ.setdefault("CT2_CUDA_ALLOW_FP16", "0")

        try:
            # FasterWhisperASR.__init__() would internally load a WhisperModel
            # itself (with its own device check). We therefore instantiate the
            # model manually and then set it directly on the backend object,
            # without calling FasterWhisperASR.__init__().
            whisper_model = WhisperModel(
                cfg.model_name,
                device=device,
                compute_type=compute_type,
                device_index=0,
            )

            # Build FasterWhisperASR as an empty shell (object.__new__ bypasses
            # __init__ and thereby the internal WhisperModel call).
            asr_backend = object.__new__(FasterWhisperASR)
            asr_backend.model = whisper_model
            asr_backend.lan = cfg.language
            # beam_size is already passed hard-coded by whisper_online.py line 133.
            # It must NOT additionally be in transcribe_kargs,
            # otherwise a 'multiple values for keyword argument' error occurs.
            # language is likewise passed directly as a positional arg.
            asr_backend.transcribe_kargs = {}
            # Further attributes expected by OnlineASRProcessor
            asr_backend.sep = " "
            asr_backend.original_language = cfg.language

            online_processor = OnlineASRProcessor(
                asr=asr_backend,
                buffer_trimming=(
                    "segment",
                    self._streaming_config.buffer_trim_s,
                ),
            )
        except Exception as exc:
            raise TranscriptionError(
                f"[asr][streaming] OnlineASRProcessor initialization failed: {exc}"
            ) from exc

        logger.info("[asr][streaming] OnlineASRProcessor ready")
        return online_processor

    def _producer(self, device: int | str | None) -> None:
        """Producer thread: microphone -> chunk_queue.

        Do not call directly - started by start() as a daemon thread.
        """
        try:
            self._recorder.stream_chunks(
                chunk_queue=self._chunk_queue,
                stop_event=self._stop_event,
                device=device,
            )
        except (DeviceNotFoundError, AudioCaptureError) as exc:
            logger.error("[asr][streaming] Producer error: %s", exc)
            self._chunk_queue.put(None)  # Wake up the consumer
        except Exception as exc:
            logger.error("[asr][streaming] Unexpected producer error: %s", exc, exc_info=True)
            self._chunk_queue.put(None)

    def _consumer(self) -> None:
        """Consumer thread: chunk_queue -> OnlineASRProcessor -> callback.

        Collects chunks until min_chunk_duration_s is reached, then passes
        them to OnlineASRProcessor. Confirmed text is passed on immediately
        via the callback.

        Do not call directly - started by start() as a daemon thread.
        """
        try:
            self._online_asr = self._build_online_asr()
        except TranscriptionError as exc:
            logger.error("[asr][streaming] Cannot start consumer: %s", exc)
            return

        cfg = self._streaming_config
        recorder_cfg = self._recorder.config
        samplerate_hz = recorder_cfg.samplerate_hz

        # Minimum number of samples before Whisper is called
        min_samples = int(cfg.min_chunk_duration_s * samplerate_hz)

        accumulated: list[np.ndarray] = []
        accumulated_samples = 0

        logger.info(
            "[asr][streaming] Consumer started min_chunk_duration_s=%s buffer_trim_s=%s",
            cfg.min_chunk_duration_s,
            cfg.buffer_trim_s,
        )

        while True:
            try:
                chunk = self._chunk_queue.get(timeout=1.0)
            except queue.Empty:
                if self._stop_event.is_set():
                    break
                continue

            if chunk is None:
                # Sentinel: stream ended, process remaining data
                if accumulated:
                    self._flush_to_asr(accumulated, samplerate_hz, cfg.log_partial)
                break

            # Ensure mono: (N, 1) or (N,) -> (N,)
            mono = chunk[:, 0] if chunk.ndim == 2 else chunk
            accumulated.append(mono)
            accumulated_samples += len(mono)

            if accumulated_samples >= min_samples:
                self._flush_to_asr(accumulated, samplerate_hz, cfg.log_partial)
                accumulated = []
                accumulated_samples = 0

        logger.info("[asr][streaming] Consumer stopped")

    def _flush_to_asr(
        self,
        chunks: list[np.ndarray],
        samplerate_hz: int,
        log_partial: bool,
    ) -> None:
        """Passes collected chunks to OnlineASRProcessor and invokes the callback.

        Args:
            chunks: List of mono audio arrays.
            samplerate_hz: Sample rate of the chunks.
            log_partial: Whether partial hypotheses are logged.
        """
        audio = np.concatenate(chunks).astype(np.float32)

        try:
            self._online_asr.insert_audio_chunk(audio)
            output = self._online_asr.process_iter()
        except Exception as exc:
            logger.error("[asr][streaming] OnlineASRProcessor error: %s", exc, exc_info=True)
            return

        if output is None:
            return

        # output = (beg_timestamp, end_timestamp, confirmed_text)
        confirmed_text: str = output[2].strip() if output[2] else ""
        partial_text: str = ""

        # OnlineASRProcessor optionally also returns partial text (depending on version)
        if hasattr(self._online_asr, "to_flush"):
            try:
                partial_result = self._online_asr.to_flush()
                if partial_result and partial_result[2]:
                    partial_text = partial_result[2].strip()
            except (IndexError, TypeError, AttributeError) as exc:
                logger.debug("[asr] to_flush() returned no partial result: %s", exc)

        if log_partial and partial_text:
            logger.debug("[asr][streaming] partial: %s", partial_text)

        if confirmed_text:
            logger.info("[asr][streaming] confirmed: %s", confirmed_text)
            try:
                self._on_text_callback(confirmed_text)
            except Exception as exc:
                logger.error("[asr][streaming] on_text_callback raised: %s", exc, exc_info=True)

    def start(self, device: int | str | None = None) -> None:
        """Starts the producer and consumer threads.

        Thread-safe. Raises if already started.

        Args:
            device: Audio input device (None=auto).

        Raises:
            ASRError: If the pipeline is already running.
        """
        with self._lock:
            if self._is_running:
                raise ASRError("[asr][streaming] Pipeline already running")

            self._stop_event.clear()
            self._is_running = True

        self._producer_thread = threading.Thread(
            target=self._producer,
            args=(device,),
            daemon=True,
            name="asr-streaming-producer",
        )
        self._consumer_thread = threading.Thread(
            target=self._consumer,
            daemon=True,
            name="asr-streaming-consumer",
        )

        logger.info("[asr][streaming] Starting pipeline")
        self._consumer_thread.start()
        self._producer_thread.start()

    def stop(self, timeout_s: float = 5.0) -> None:
        """Stops the pipeline and waits for the threads to end cleanly.

        Thread-safe. No error if already stopped.

        Args:
            timeout_s: Maximum wait time in seconds per thread.
        """
        with self._lock:
            if not self._is_running:
                return
            self._is_running = False

        logger.info("[asr][streaming] Stopping pipeline")
        self._stop_event.set()

        if self._producer_thread and self._producer_thread.is_alive():
            self._producer_thread.join(timeout=timeout_s)
            if self._producer_thread.is_alive():
                logger.warning("[asr][streaming] Producer thread did not stop within timeout")

        if self._consumer_thread and self._consumer_thread.is_alive():
            self._consumer_thread.join(timeout=timeout_s)
            if self._consumer_thread.is_alive():
                logger.warning("[asr][streaming] Consumer thread did not stop within timeout")

        logger.info("[asr][streaming] Pipeline stopped")

    @property
    def is_running(self) -> bool:
        """Thread-safe read access to the running state."""
        with self._lock:
            return self._is_running
