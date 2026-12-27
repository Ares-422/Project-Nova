"""Microphone capture with voice activity detection or push-to-talk."""

from __future__ import annotations

import logging
import queue
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
import sounddevice as sd
import soundfile as sf

from ..config import RecorderConfig
from ..exceptions import (
    AudioCaptureError,
    DeviceNotFoundError,
)
from . import LOGGER_NAME
from .constants import POLL_INTERVAL_S

logger = logging.getLogger(LOGGER_NAME)


class VoiceActivityRecorder:
    """CPU-optimized audio recorder with RMS-based voice activity detection.

    Can be used both as a full recorder (record_on_speech / record_push_to_talk)
    and as a pure audio source for the StreamingASRPipeline.

    Attributes:
        config: RecorderConfig instance with recording parameters.
        is_recording: Status flag during recording. Not thread-safe for
            external access - read-only use.
    """

    def __init__(self, config: RecorderConfig) -> None:
        self.config = config
        self.is_recording: bool = False
        self._audio_buffer: list[np.ndarray] = []
        self._lock = threading.Lock()
        self.dtype = getattr(np, self.config.audio_dtype.lower(), np.float32)

    def _normalize_device(self, device: int | str | tuple | list | None) -> int | str | None:
        if device is None:
            return None
        if isinstance(device, (tuple, list)) and device:
            return device[0]
        return device

    def _resolve_input_device(self, device: int | str | None) -> int | str | None:
        """Determines a usable input device.

        Args:
            device: Requested device (None = auto).

        Returns:
            Resolved device or None.

        Raises:
            DeviceNotFoundError: If no input device is available.
        """
        try:
            logger.info("[asr] sounddevice default.device=%s", sd.default.device)
            devices = sd.query_devices()
            input_list = [dev for dev in devices if dev["max_input_channels"] > 0]
            logger.info(
                "[asr] Available input devices (%s): %s",
                len(input_list),
                [dev["name"] for dev in input_list],
            )
        except Exception as exc:
            logger.warning("[asr] Could not enumerate sounddevice devices: %s", exc, exc_info=True)
            devices = []

        device = self._normalize_device(device)
        if device is not None:
            try:
                info = sd.query_devices(device, "input")
                if info and info["max_input_channels"] > 0:
                    logger.info("[asr] Using requested input device: %s", info.get("name", device))
                    return device
            except Exception as exc:
                logger.warning("[asr] Requested input device not available: %s", exc, exc_info=True)

        try:
            default_device = self._normalize_device(sd.default.device)
            if default_device is not None:
                try:
                    info = sd.query_devices(default_device, "input")
                    if info and info["max_input_channels"] > 0:
                        logger.info(
                            "[asr] Using default input device: %s",
                            info.get("name", default_device),
                        )
                        return default_device
                except Exception as exc:
                    logger.warning("[asr] Default input device unavailable: %s", exc, exc_info=True)
        except Exception as exc:
            logger.warning("[asr] Could not resolve default device: %s", exc, exc_info=True)

        for idx, dev in enumerate(devices or sd.query_devices()):
            if dev["max_input_channels"] > 0:
                logger.info("[asr] Selecting first available input device: %s", dev["name"])
                return idx

        raise DeviceNotFoundError("[asr] No input device available")

    def record_on_speech(
        self,
        output_file: Path,
        device: int | str | None = None,
    ) -> Path:
        """Records audio once speech is detected, using RMS-based VAD.

        Args:
            output_file: Path to the output file (WAV).
            device: Audio device (None=auto, or device index/name).

        Returns:
            Path to the recorded WAV file.

        Raises:
            DeviceNotFoundError: If no input device is available.
            AudioCaptureError: On critical audio errors or timeout.
        """
        self._cleanup_file(output_file)
        self._audio_buffer.clear()

        cfg = self.config
        silence_samples = int(cfg.silence_duration_s * cfg.samplerate_hz)
        max_samples = int(cfg.max_duration_s * cfg.samplerate_hz)

        speech_detected_event = threading.Event()
        stop_event = threading.Event()
        silent_samples_count = 0
        total_samples = 0

        def _callback(indata: np.ndarray, frames: int, time_info: Any, status: sd.CallbackFlags) -> None:
            nonlocal silent_samples_count, total_samples

            if stop_event.is_set():
                raise sd.CallbackStop()
            if total_samples >= max_samples:
                stop_event.set()
                raise sd.CallbackStop()
            if status:
                logger.warning("[asr] InputStream callback status: %s", status)

            rms = float(np.sqrt(np.mean(indata * indata)))
            peak = float(np.max(np.abs(indata)))

            if not speech_detected_event.is_set() and rms > cfg.silence_threshold:
                logger.info("[asr] Speech detected, starting recording (rms=%s peak=%s)", rms, peak)
                speech_detected_event.set()
                self._audio_buffer.append(indata.copy())
                total_samples += len(indata)
                return

            if speech_detected_event.is_set():
                self._audio_buffer.append(indata.copy())
                total_samples += len(indata)
                if rms < cfg.silence_threshold:
                    silent_samples_count += len(indata)
                else:
                    silent_samples_count = 0
                if silent_samples_count >= silence_samples:
                    logger.info("[asr] Silence detected, stopping recording")
                    stop_event.set()
                    raise sd.CallbackStop()

        resolved_device = self._resolve_input_device(device)
        if resolved_device is None:
            raise DeviceNotFoundError("[asr] Could not resolve input device")

        logger.info(
            "[asr] Record parameters: output=%s samplerate=%s channels=%s "
            "threshold=%s silence_dur=%s device=%s",
            output_file,
            cfg.samplerate_hz,
            cfg.channels,
            cfg.silence_threshold,
            cfg.silence_duration_s,
            resolved_device,
        )

        try:
            sd.check_input_settings(
                device=resolved_device,
                samplerate=cfg.samplerate_hz,
                channels=cfg.channels,
                dtype=self.dtype,
            )
        except Exception as exc:
            raise AudioCaptureError(
                f"[asr] Device does not support settings (device={resolved_device}, "
                f"samplerate={cfg.samplerate_hz}, channels={cfg.channels}): {exc}"
            ) from exc

        logger.info(
            "[asr] Waiting for speech... samplerate=%s threshold=%s timeout=%s device=%s",
            cfg.samplerate_hz,
            cfg.silence_threshold,
            cfg.wait_for_speech_timeout_s,
            resolved_device,
        )

        try:
            with sd.InputStream(
                samplerate=cfg.samplerate_hz,
                device=resolved_device,
                channels=cfg.channels,
                callback=_callback,
                blocksize=cfg.chunk_size,
                dtype=self.dtype,
            ):
                start_wait_time_s = time.time()
                while not speech_detected_event.is_set() and not stop_event.is_set():
                    time.sleep(POLL_INTERVAL_S)
                    if time.time() - start_wait_time_s > cfg.wait_for_speech_timeout_s:
                        logger.warning("[asr] No speech detected within timeout")
                        stop_event.set()
                        raise AudioCaptureError("[asr] No speech detected within timeout")
                stop_event.wait()
        except sd.CallbackStop:
            pass
        except AudioCaptureError:
            raise
        except Exception as exc:
            raise AudioCaptureError(f"[asr] Error during recording stream: {exc}") from exc

        logger.info("[asr] Finished stream; buffer length=%s", len(self._audio_buffer))
        if not self._audio_buffer:
            raise AudioCaptureError(f"[asr] No audio data captured for output {output_file}")

        audio_data = np.concatenate(self._audio_buffer, axis=0)
        logger.info(
            "[asr] Write audio output=%s shape=%s dtype=%s",
            output_file,
            audio_data.shape,
            audio_data.dtype,
        )
        try:
            sf.write(output_file, audio_data, cfg.samplerate_hz, subtype="PCM_16")
            file_size = output_file.stat().st_size
            logger.info("[asr] Audio file written %s size=%s", output_file, file_size)
            return output_file
        except Exception as exc:
            raise AudioCaptureError(f"[asr] Failed to write audio file: {exc}") from exc

    def record_push_to_talk(
        self,
        output_file: Path,
        max_duration_s: float = 30.0,
        device: int | str | None = None,
    ) -> Path:
        """Records audio via push-to-talk (Enter to start/stop).

        Args:
            output_file: Path to the output file.
            max_duration_s: Maximum duration in seconds.
            device: Audio device.

        Returns:
            Path to the recorded file.

        Raises:
            DeviceNotFoundError: If no device is found.
            AudioCaptureError: If no data was recorded.
        """
        self._cleanup_file(output_file)

        logger.info("[asr] PTT mode: Press ENTER to start recording")
        input()

        max_samples = int(max_duration_s * self.config.samplerate_hz)
        recording_buffer = np.zeros((max_samples, 1), dtype=self.dtype)
        samples_recorded = 0

        def _ptt_callback(indata: np.ndarray, frames: int, time_info: Any, status: sd.CallbackFlags) -> None:
            nonlocal samples_recorded
            end_idx = min(samples_recorded + len(indata), max_samples)
            recording_buffer[samples_recorded:end_idx] = indata[: end_idx - samples_recorded]
            samples_recorded = end_idx

        resolved_device = self._resolve_input_device(device) if device is not None else None
        if device is not None and resolved_device is None:
            raise DeviceNotFoundError("[asr] Could not resolve PTT input device")

        try:
            with sd.InputStream(
                samplerate=self.config.samplerate_hz,
                device=resolved_device,
                channels=1,
                callback=_ptt_callback,
                blocksize=self.config.chunk_size,
                dtype=self.dtype,
            ):
                logger.info("[asr] Recording... Press ENTER to stop")
                input()

            if samples_recorded == 0:
                raise AudioCaptureError("[asr] No audio data recorded in PTT mode")

            sf.write(output_file, recording_buffer[:samples_recorded], self.config.samplerate_hz)
            return output_file
        except AudioCaptureError:
            raise
        except Exception as exc:
            raise AudioCaptureError(f"[asr] PTT Recording failed: {exc}") from exc

    def stream_chunks(
        self,
        chunk_queue: queue.Queue[np.ndarray | None],
        stop_event: threading.Event,
        device: int | str | None = None,
    ) -> None:
        """Streams audio chunks continuously into a queue.

        Intended as the producer for StreamingASRPipeline. Blocks until
        stop_event is set. Puts None into the queue as a sentinel
        when stopped.

        Thread-safe: yes (only writes to the queue, reads stop_event).

        Args:
            chunk_queue: Queue that np.ndarray chunks are written to.
            stop_event: Event to stop the stream.
            device: Audio device (None=auto).

        Raises:
            DeviceNotFoundError: If no input device is available.
            AudioCaptureError: On critical audio errors.
        """
        resolved_device = self._resolve_input_device(device)
        if resolved_device is None:
            raise DeviceNotFoundError("[asr] Could not resolve input device for streaming")

        cfg = self.config

        try:
            sd.check_input_settings(
                device=resolved_device,
                samplerate=cfg.samplerate_hz,
                channels=cfg.channels,
                dtype=self.dtype,
            )
        except Exception as exc:
            raise AudioCaptureError(f"[asr] Device does not support streaming settings: {exc}") from exc

        def _stream_callback(
            indata: np.ndarray, frames: int, time_info: Any, status: sd.CallbackFlags
        ) -> None:
            if stop_event.is_set():
                raise sd.CallbackStop()
            if status:
                logger.warning("[asr] Stream callback status: %s", status)
            try:
                chunk_queue.put_nowait(indata.copy())
            except queue.Full:
                logger.warning("[asr] Audio chunk queue full, dropping chunk")

        logger.info(
            "[asr] Starting audio stream device=%s samplerate=%s chunk_size=%s",
            resolved_device,
            cfg.samplerate_hz,
            cfg.chunk_size,
        )

        try:
            with sd.InputStream(
                samplerate=cfg.samplerate_hz,
                device=resolved_device,
                channels=cfg.channels,
                callback=_stream_callback,
                blocksize=cfg.chunk_size,
                dtype=self.dtype,
            ):
                stop_event.wait()
        except sd.CallbackStop:
            pass
        except Exception as exc:
            raise AudioCaptureError(f"[asr] Streaming audio failed: {exc}") from exc
        finally:
            chunk_queue.put(None)  # Sentinel for the consumer
            logger.info("[asr] Audio stream stopped")

    def _cleanup_file(self, filepath: Path) -> None:
        try:
            if filepath.exists():
                filepath.unlink()
        except OSError:
            logger.warning("[asr] Could not remove stale audio file: %s", filepath)
