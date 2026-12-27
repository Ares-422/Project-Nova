"""Tests for Drama-3 text preparation: protect cues, emotion -> stage direction."""

from process.llm_funcs.core.chat_loop import _trim_incomplete
from process.llm_funcs.shared.output_tags import strip_tags
from process.tts_func import tts_client
from process.tts_func.tts_directions import apply_emotion_direction, emotion_direction
from process.tts_func.tts_preprocess import clean_llm_output, clean_tts_input, prepare_tts_texts

# ── clean_tts_input ──────────────────────────────────────────────────────────


def test_clean_tts_input_keeps_cues_and_word_tags():
    out = clean_tts_input("[warm, affectionate and playful] Hey you! <whisper>Come-closer.</whisper>")
    assert out == "[warm, affectionate and playful] Hey you! <whisper>Come closer.</whisper>"


def test_clean_tts_input_still_cleans_spoken_parts():
    # Hyphen -> space, remove bracket content and special chars - only in the spoken text.
    out = clean_tts_input("[sing-song tone] Hi *there* (laughs) you #1")
    assert out == "[sing-song tone] Hi there you 1"


def test_clean_tts_input_sanitises_cue_content():
    assert clean_tts_input('[soft "giggle" <b>] Hi.') == "[soft giggle b] Hi."


def test_clean_tts_input_returns_empty_without_speech():
    assert clean_tts_input("[soft giggle, teasing tone]") == ""
    assert clean_tts_input("<whisper></whisper>") == ""
    assert clean_tts_input("   ") == ""


def test_clean_tts_input_without_cues_matches_clean_llm_output():
    text = "Hello - world! (aside) It's 3.5 now."
    assert clean_tts_input(text) == clean_llm_output(text)


def test_prepare_tts_texts_returns_clean_and_directed_text():
    spoken, tts = prepare_tts_texts(
        "Hey you! Come closer.",
        "[soft giggle, teasing tone] Hey you! <whisper>Come closer.</whisper>",
    )
    assert spoken == "Hey you! Come closer."
    assert tts == "[soft giggle, teasing tone] Hey you! <whisper>Come closer.</whisper>"


def test_prepare_tts_texts_falls_back_to_speak_text():
    assert prepare_tts_texts("Hello there.") == ("Hello there.", "Hello there.")
    assert prepare_tts_texts("(only brackets)", "[x y] (only brackets)") == ("", "")


# ── EMOTION -> stage direction ───────────────────────────────────────────────


def test_emotion_direction_bands_by_intensity():
    assert emotion_direction("happy", 0.2) == "lightly cheerful"
    assert emotion_direction("happy", 0.6) == "warm and cheerful"
    assert emotion_direction("happy", 0.9) == "bright, joyful and delighted"
    assert emotion_direction("happy", None) == "warm and cheerful"


def test_calm_at_low_intensity_and_unknown_labels_add_nothing():
    assert emotion_direction("calm", 0.2) is None
    assert emotion_direction("calm", 0.9) == "calm and relaxed"  # never "sleepy" at the default value
    assert emotion_direction("excited", 0.9) is None
    assert emotion_direction(None, 0.9) is None


def test_apply_emotion_direction_prepends_cue():
    assert apply_emotion_direction("Hi there.", "sad", 0.8) == "[deeply sad, voice trembling] Hi there."


def test_own_cue_has_priority_over_emotion():
    text = "[teasing tone] Hi there."
    assert apply_emotion_direction(text, "sad", 0.8) == text


# ── Client ───────────────────────────────────────────────────────────────────


def _post_capture(tmp_path, monkeypatch, **cfg):
    reference_audio = tmp_path / "reference.wav"
    reference_audio.write_bytes(b"reference")
    captured = {}

    class Response:
        def raise_for_status(self):
            pass

        def iter_content(self, chunk_size):
            yield b"RIFF-audio"

    def fake_post(url, **kwargs):
        captured["json"] = kwargs["json"]
        return Response()

    monkeypatch.setattr(tts_client.requests, "post", fake_post)
    config = tts_client.TTSConfig(
        server_url="http://127.0.0.1:8081",
        ref_audio_path=reference_audio,
        prompt_text="x",
        **cfg,
    )
    return config, captured


def test_client_sends_emotion_as_direction(tmp_path, monkeypatch):
    config, captured = _post_capture(tmp_path, monkeypatch)
    tts_client.generate_tts_audio(
        "Hi there.", tmp_path / "o.wav", config=config, emotion="happy", emotion_intensity=0.9
    )
    assert captured["json"]["input"] == "[bright, joyful and delighted] Hi there."


def test_client_can_disable_emotion_directions(tmp_path, monkeypatch):
    config, captured = _post_capture(tmp_path, monkeypatch, emotion_directions=False)
    tts_client.generate_tts_audio(
        "Hi there.", tmp_path / "o.wav", config=config, emotion="happy", emotion_intensity=0.9
    )
    assert captured["json"]["input"] == "Hi there."


# ── History / chat loop ──────────────────────────────────────────────────────


def test_strip_tags_removes_cues_and_word_tags_for_history():
    assert strip_tags("[EMOTION:happy 0.8][warm and playful] Hi <whisper>you</whisper>.") == "Hi you."


def test_trim_incomplete_keeps_reply_ending_in_closing_word_tag():
    text = "Hi there friend. <whisper>Come closer.</whisper>"
    assert _trim_incomplete(text) == text
