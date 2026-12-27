import numpy as np
import soundfile as sf

from process.tts_func import tts_client


def test_generate_tts_audio_uses_audiocpp_openai_payload(tmp_path, monkeypatch):
    reference_audio = tmp_path / "reference.wav"
    reference_audio.write_bytes(b"reference")
    output_audio = tmp_path / "generated.wav"
    captured = {}

    class Response:
        def raise_for_status(self):
            pass

        def iter_content(self, chunk_size):
            assert chunk_size == 8192
            yield b"RIFF-audio"

    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["kwargs"] = kwargs
        return Response()

    monkeypatch.setattr(tts_client.requests, "post", fake_post)
    config = tts_client.TTSConfig(
        server_url="http://127.0.0.1:8081",
        ref_audio_path=reference_audio,
        prompt_text="Exact reference transcript",
        model="drama-3",
        top_k=4097,
    )

    result = tts_client.generate_tts_audio(
        "Hello from Drama 3",
        output_audio,
        config=config,
    )

    assert result == output_audio
    assert output_audio.read_bytes() == b"RIFF-audio"
    assert captured["url"] == "http://127.0.0.1:8081/v1/audio/speech"
    assert captured["kwargs"]["json"] == {
        "model": "drama-3",
        "input": "Hello from Drama 3",
        "voice_ref": str(reference_audio.resolve()),
        "options": {
            "reference_text": "Exact reference transcript",
            "top_k": 4097,
        },
    }


def test_generate_tts_audio_uses_chatterbox_payload_and_filters_cues(tmp_path, monkeypatch):
    reference_audio = tmp_path / "ref_audio.wav"
    reference_audio.write_bytes(b"reference")
    output_audio = tmp_path / "generated.wav"
    captured = {}

    class Response:
        def raise_for_status(self):
            pass

        def iter_content(self, chunk_size):
            yield b"RIFF-audio"

    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["kwargs"] = kwargs
        return Response()

    monkeypatch.setattr(tts_client.requests, "post", fake_post)
    config = tts_client.TTSConfig(
        server_url="http://127.0.0.1:8004",
        ref_audio_path=reference_audio,
        model="chatterbox-turbo",
        api_format="chatterbox",
        emotion_directions=False,
    )

    result = tts_client.generate_tts_audio(
        "[warm and cheerful] Hello <whisper>there</whisper> [laugh] [EMOTION:happy 0.8]",
        output_audio,
        config=config,
    )

    assert result == output_audio
    assert output_audio.read_bytes() == b"RIFF-audio"
    assert captured["url"] == "http://127.0.0.1:8004/v1/audio/speech"
    assert captured["kwargs"]["json"] == {
        "model": "chatterbox-turbo",
        "input": "Hello there [laugh]",
        "voice": "ref_audio.wav",
        "response_format": "wav",
        "language": "en",
    }


def test_chatterbox_health_requires_loaded_model(monkeypatch, tmp_path):
    class Response:
        status_code = 200

        @staticmethod
        def json():
            return {"loaded": True}

    reference_audio = tmp_path / "reference.wav"
    reference_audio.write_bytes(b"reference")
    requested = {}

    def fake_get(url, **kwargs):
        requested["url"] = url
        return Response()

    monkeypatch.setattr(tts_client.requests, "get", fake_get)
    config = tts_client.TTSConfig(
        server_url="http://127.0.0.1:8004",
        ref_audio_path=reference_audio,
        api_format="chatterbox",
    )

    assert tts_client.check_tts_server_health(config)
    assert requested["url"] == "http://127.0.0.1:8004/api/model-info"


def test_generate_tts_audio_applies_configured_output_gain(tmp_path, monkeypatch):
    reference_audio = tmp_path / "reference.wav"
    reference_audio.write_bytes(b"reference")
    output_audio = tmp_path / "generated.wav"
    response_audio = tmp_path / "response.wav"
    sf.write(response_audio, np.full(240, 0.2, dtype=np.float32), 24000)
    response_bytes = response_audio.read_bytes()

    class Response:
        def raise_for_status(self):
            pass

        def iter_content(self, chunk_size):
            yield response_bytes

    monkeypatch.setattr(tts_client.requests, "post", lambda *args, **kwargs: Response())
    config = tts_client.TTSConfig(
        server_url="http://127.0.0.1:8081",
        ref_audio_path=reference_audio,
        output_gain_db=6.0,
    )

    tts_client.generate_tts_audio("Hello", output_audio, config=config)

    audio, _ = sf.read(output_audio, dtype="float32")
    assert 0.39 < np.max(np.abs(audio)) < 0.41


def test_output_gain_limits_peak_to_prevent_clipping(tmp_path):
    output = tmp_path / "loud.wav"
    sf.write(output, np.full(240, 0.8, dtype=np.float32), 24000)

    tts_client.apply_output_gain(output, 6.0)

    audio, _ = sf.read(output, dtype="float32")
    assert 0.97 < np.max(np.abs(audio)) <= 0.98
