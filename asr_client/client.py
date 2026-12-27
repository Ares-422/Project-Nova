from __future__ import annotations

"""
ASR client entry point.

Starts either the classic batch pipeline (mode: speech/ptt)
or the streaming pipeline (mode: streaming), depending on the configuration.
Sends transcribed text to the Main Chat server using the defined queue protocol.

Usage:
  python -m asr_client          (module)
  python .../asr_client/client.py  (direct, development entry point only)
"""

import logging
import sys
import time
from pathlib import Path

import requests

# Support imports from both the project root and the server package directory.
_project_root = Path(__file__).resolve().parent.parent
_server_root = _project_root / "server"
for _path in (_project_root, _server_root):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

# Allows both direct script invocation and module invocation.
# Manipulating sys.path is explicitly allowed here because this is an entry point
# (see Coding Guidelines ch. 2: "outside of entry points").
if __package__ is None or __package__ == "":
    from asr_client.asr_auto_record import (
        ASRPipeline,
        StreamingASRPipeline,
        VoiceActivityRecorder,
        WhisperTranscriber,
    )
    from asr_client.config import ASRConfig
    from asr_client.exceptions import (
        AudioCaptureError,
        DeviceNotFoundError,
        TranscriptionError,
    )
    from process.vrm_func.vrm_ping import vrm_set_state
else:
    from process.vrm_func.vrm_ping import vrm_set_state

    from .asr_auto_record import (
        ASRPipeline,
        StreamingASRPipeline,
        VoiceActivityRecorder,
        WhisperTranscriber,
    )
    from .config import ASRConfig
    from .exceptions import (
        AudioCaptureError,
        DeviceNotFoundError,
        TranscriptionError,
    )

from config_hub.config_hub import HUB
from config_hub.security import auth_headers

AUDIO_OUTPUT_DIR = Path(HUB.project_root) / "audio"
AUDIO_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

logger = logging.getLogger(__name__)


def setup_logging() -> None:
    """Sets up the root logger with a StreamHandler (only if no handlers exist yet)."""
    root_logger = logging.getLogger()
    if not root_logger.handlers:
        handler = logging.StreamHandler()
        formatter = logging.Formatter("%(asctime)s - %(levelname)s - %(message)s")
        handler.setFormatter(formatter)
        root_logger.addHandler(handler)
    root_logger.setLevel(logging.INFO)
    logger.setLevel(logging.INFO)


def _is_cuda_available() -> bool:
    """Checks whether CUDA is available (preparation for dependency injection).

    Returns:
        True if torch and CUDA are available, otherwise False.
    """
    try:
        import torch

        return torch.cuda.is_available()
    except ImportError:
        return False


def _send_to_server(text: str, server_url: str, retries: int = 2) -> bool:
    """Sends transcribed text to the chat server (queue protocol).

    Uses the exactly defined, lean JSON format for the
    Main Chat queue.

    Args:
        text: Transcribed text.
        server_url: Base URL of the chat server.
        retries: Number of retry attempts on error.

    Returns:
        True if successfully enqueued, False otherwise.
    """
    # ── New queue protocol for the Main Chat ──
    payload = {
        "text": text,
        "emotion": None,  # ASR provides no emotion by default
    }

    endpoint = f"{server_url.rstrip('/')}/message"

    for attempt in range(1, retries + 2):
        try:
            response = requests.post(
                endpoint,
                json=payload,
                headers=auth_headers(),
                timeout=5,
            )
            if response.status_code == 200:
                logger.info(
                    "[asr] Server accepted message into queue – id=%s",
                    response.json().get("message_id"),
                )
                return True
            logger.warning(
                "[asr] Server returned %s: %s",
                response.status_code,
                response.text[:80],
            )
        except requests.ConnectionError:
            logger.warning("[asr] Cannot reach server at %s (attempt %s)", endpoint, attempt)
        except requests.Timeout:
            logger.warning("[asr] Server request timed out (attempt %s)", attempt)
        except (requests.RequestException, ValueError, AttributeError) as exc:
            logger.error("[asr] Unexpected send error: %s", exc)

        if attempt <= retries:
            time.sleep(1.0)

    return False


def _run_batch(asr_cfg: ASRConfig, is_cuda: bool) -> None:
    """Batch mode: record -> transcribe -> send. Classic pipeline.

    Args:
        asr_cfg: Loaded ASR configuration.
        is_cuda: Whether CUDA is available.
    """
    server_url: str = asr_cfg.get("chat_server_url")
    device = asr_cfg.get("device")
    mode: str = asr_cfg.get("mode")
    output_file = AUDIO_OUTPUT_DIR / asr_cfg.get("output_file")

    recorder = VoiceActivityRecorder(asr_cfg.get_recorder_config())
    transcriber = WhisperTranscriber(asr_cfg.get_transcriber_config(), is_cuda_available=is_cuda)
    pipeline = ASRPipeline(recorder, transcriber)

    logger.info("[asr] Batch mode active (mode=%s). Say something. Ctrl+C to quit.", mode)

    iteration = 0
    while True:
        try:
            iteration += 1
            logger.info("[asr] Iteration #%d: Listening for speech...", iteration)
            vrm_set_state("listening")

            try:
                audio_path, text, elapsed_s = pipeline.process_speech(
                    output_file=output_file,
                    mode=mode,
                    device=device,
                )
            except (DeviceNotFoundError, AudioCaptureError) as exc:
                logger.error("[asr] Recording failed: %s", exc)
                vrm_set_state("idle")
                continue
            except TranscriptionError as exc:
                logger.error("[asr] Transcription failed: %s", exc)
                vrm_set_state("idle")
                continue

            logger.info("[asr] Transcription completed in %.2fs", elapsed_s)

            if not text:
                logger.info("[asr] Could not understand speech, trying again...")
                vrm_set_state("idle")
                continue

            logger.info("[asr] Recognized text: %s", text)
            ok = _send_to_server(text, server_url)
            if ok:
                logger.info("[asr] Message sent to server queue successfully")
                # State deliberately stays on 'listening' - chat_server switches
                # to 'thinking' itself once the pipeline picks up the job
                # (avoids unnecessary listening->idle->thinking flicker).
            else:
                logger.warning("[asr] Failed to send message to server queue")
                vrm_set_state("idle")

        except KeyboardInterrupt:
            logger.info("[asr] Batch client stopped by user")
            vrm_set_state("idle")
            break
        except Exception as exc:
            logger.error("[asr] Unexpected error in iteration %d: %s", iteration, exc, exc_info=True)
            vrm_set_state("idle")
            time.sleep(1)


def _run_streaming(asr_cfg: ASRConfig, is_cuda: bool) -> None:
    """Streaming mode: Silero VAD + whisper-streaming Local Agreement.

    Text is output while the speaker is still talking (~1s latency).
    Confirmed text is sent to the server immediately.

    Args:
        asr_cfg: Loaded ASR configuration.
        is_cuda: Whether CUDA is available.
    """
    server_url: str = asr_cfg.get("chat_server_url")
    device = asr_cfg.get("device")

    recorder = VoiceActivityRecorder(asr_cfg.get_recorder_config())

    def _on_confirmed_text(text: str) -> None:
        """Callback: called from the consumer thread as soon as text is confirmed."""
        logger.info("[asr] Confirmed text: %s", text)
        ok = _send_to_server(text, server_url)
        if not ok:
            logger.warning("[asr] Failed to send confirmed text to server queue")

    pipeline = StreamingASRPipeline(
        recorder=recorder,
        transcriber_config=asr_cfg.get_transcriber_config(),
        streaming_config=asr_cfg.get_streaming_config(),
        is_cuda_available=is_cuda,
        on_text_callback=_on_confirmed_text,
    )

    logger.info("[asr] Streaming mode active. Say something. Ctrl+C to quit.")

    try:
        pipeline.start(device=device)
        # Streaming = continuous listening without discrete iterations as
        # in batch mode - 'listening' is therefore set once instead of
        # switching per utterance. chat_server takes over with 'thinking'
        # as soon as confirmed text reaches the queue.
        vrm_set_state("listening")
        while pipeline.is_running:
            time.sleep(0.1)
    except KeyboardInterrupt:
        logger.info("[asr] Streaming client stopped by user")
    finally:
        pipeline.stop(timeout_s=5.0)
        vrm_set_state("idle")


def main() -> None:
    """Entry point: loads the config and starts the matching mode."""
    setup_logging()
    asr_cfg = ASRConfig()

    server_url: str = asr_cfg.get("chat_server_url")
    mode: str = asr_cfg.get("mode")
    is_cuda = _is_cuda_available()

    logger.info("[asr] ASR Client starting (mode=%s)", mode)
    logger.info("[asr] Server URL: %s", server_url)
    logger.info("[asr] CUDA available: %s", is_cuda)

    if mode == "streaming":
        _run_streaming(asr_cfg, is_cuda)
    else:
        _run_batch(asr_cfg, is_cuda)


def run_client() -> None:
    """Alias for main() - public API of the package."""
    main()


if __name__ == "__main__":
    main()
