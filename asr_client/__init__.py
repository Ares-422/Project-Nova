"""
ASR client package.

Provides recording, transcription and the streaming pipeline.
The entry point is client.main() or __main__.py.
"""

from .asr_auto_record import (
    ASRPipeline,
    StreamingASRPipeline,
    VoiceActivityRecorder,
    WhisperTranscriber,
    record_on_speech,
    transcribe_audio,
)
from .client import main, run_client
from .config import (
    ASRConfig,
    RecorderConfig,
    StreamingConfig,
    TranscriberConfig,
    load_asr_config,
)

__all__ = [
    "main",
    "run_client",
    "ASRConfig",
    "RecorderConfig",
    "StreamingConfig",
    "TranscriberConfig",
    "load_asr_config",
    "ASRPipeline",
    "StreamingASRPipeline",
    "VoiceActivityRecorder",
    "WhisperTranscriber",
    "record_on_speech",
    "transcribe_audio",
]
