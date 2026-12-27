"""Local Chatterbox Turbo launcher with a warmed Nova reference voice."""

import io
import logging
import sys
import wave
from contextlib import asynccontextmanager
from pathlib import Path

import yaml

PROJECT_ROOT = Path(__file__).resolve().parents[1]
CHATTERBOX_DIR = PROJECT_ROOT / "tools" / "chatterbox"
TTS_CONFIG_PATH = PROJECT_ROOT / "character_files" / "modules" / "tts_config.yaml"
sys.path.insert(0, str(CHATTERBOX_DIR))

# The Chatterbox server must be imported before uvicorn, as it always was.
# isort: off
import server
import uvicorn

# isort: on

logger = logging.getLogger("nova.chatterbox")
original_lifespan = server.app.router.lifespan_context


def get_configured_reference_path() -> Path:
    with TTS_CONFIG_PATH.open(encoding="utf-8") as config_file:
        config = yaml.safe_load(config_file) or {}

    tts_client_config = config.get("tts_client_config", {})
    reference_path = tts_client_config.get("ref_audio_path")
    if not isinstance(reference_path, str) or not reference_path.strip():
        raise RuntimeError(f"tts_client_config.ref_audio_path is missing from {TTS_CONFIG_PATH}.")

    reference_path = Path(reference_path)
    if not reference_path.is_absolute():
        reference_path = PROJECT_ROOT / reference_path
    reference_path = reference_path.resolve()

    server_reference_dir = server.get_reference_audio_path(ensure_absolute=True).resolve()
    if reference_path.parent != server_reference_dir:
        raise RuntimeError(
            "Configured ref_audio_path must be inside the Chatterbox reference "
            f"folder ({server_reference_dir}); got {reference_path}."
        )
    if not reference_path.is_file():
        raise FileNotFoundError(f"Configured reference audio file does not exist: {reference_path}")
    return reference_path


@asynccontextmanager
async def lifespan(app):
    async with original_lifespan(app):
        if not server.engine.MODEL_LOADED:
            raise RuntimeError("Chatterbox Turbo failed to load; TTS cannot start.")

        reference_path = get_configured_reference_path()
        request = server.OpenAISpeechRequest(
            **{
                "model": "chatterbox-turbo",
                "input": "Nova is ready.",
                "voice": reference_path.name,
                "response_format": "wav",
                "language": server.get_gen_default_language(),
            }
        )
        response = await server.openai_speech_endpoint(request)
        if response.status_code != 200:
            raise RuntimeError(f"Chatterbox startup test returned HTTP {response.status_code}.")

        audio_bytes = b"".join([chunk async for chunk in response.body_iterator])
        if not audio_bytes:
            raise RuntimeError("Chatterbox startup test returned empty audio.")
        try:
            with wave.open(io.BytesIO(audio_bytes), "rb") as generated_audio:
                frame_count = generated_audio.getnframes()
                sample_rate = generated_audio.getframerate()
                frame_data = generated_audio.readframes(frame_count)
                expected_frame_bytes = (
                    frame_count * generated_audio.getnchannels() * generated_audio.getsampwidth()
                )
        except (wave.Error, EOFError) as exc:
            raise RuntimeError("Chatterbox startup test did not return a valid WAV file.") from exc

        if (
            frame_count <= 0
            or sample_rate <= 0
            or expected_frame_bytes <= 0
            or len(frame_data) != expected_frame_bytes
        ):
            raise RuntimeError("Chatterbox startup test returned empty or incomplete audio.")

        logger.info(
            "Chatterbox startup test passed: generated %.2f s of WAV audio at %d Hz using voice '%s'.",
            frame_count / sample_rate,
            sample_rate,
            reference_path.name,
        )
        yield


server.app.router.lifespan_context = lifespan

if __name__ == "__main__":
    uvicorn.run(server.app, host="127.0.0.1", port=8004, log_level="info", workers=1)
