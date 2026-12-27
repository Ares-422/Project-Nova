"""Streaming turn: MOTION toggles survive chunk boundaries, CUSTOM events keep their position."""

from types import SimpleNamespace

from chat_server import streaming
from process.llm_funcs.shared.motion_tags import MotionConfig

CATALOG = {
    "clip": [{"name": "Idle sway", "id": "idle_sway", "description": "", "loop": True}],
    "sequence": [],
}


def _run(monkeypatch, tmp_path, chunks):
    sent = []

    def fake_tts(text, path, **kwargs):
        path.write_bytes(b"RIFF")

    monkeypatch.setattr(streaming, "generate_tts_audio", fake_tts)
    monkeypatch.setattr(streaming, "compute_wav_duration_s", lambda path: 4.0)
    monkeypatch.setattr(streaming, "vrm_talk", lambda *a, **kw: sent.append(kw["script"]))
    monkeypatch.setattr(streaming.time, "sleep", lambda s: None)

    ai = SimpleNamespace(
        _animation_names=[],
        get_embedder=lambda: None,
        get_vfx_catalog=lambda: {},
        get_motion_config=lambda: MotionConfig({"eyes.roll": "", "head.tilt.left": ""}),
        get_custom_catalog=lambda: CATALOG,
        chat_streaming=lambda user_input, on_chunk: [on_chunk(c) for c in chunks] and "".join(chunks),
    )
    streaming.run_streaming_turn(
        ai,
        "hi",
        tts_config=None,
        vrm_server_url="http://x",
        default_expression="neutral",
        audio_public_dir=tmp_path,
    )
    return sent


def _motions(script):
    return [(e["name"], e["enabled"], e["at_seconds"]) for e in script if e["type"] == "motion"]


def test_motion_spanning_chunks_is_switched_on_again_and_then_off(monkeypatch, tmp_path):
    sent = _run(
        monkeypatch,
        tmp_path,
        [
            "Hm [MOTION:eyes.roll]ja, klar. ",  # on, never closed in this chunk
            "Wirklich so? ",  # no tag: must carry the motion on
            "Na gut[MOTION:eyes.roll] dann eben.",  # off
        ],
    )
    assert [m[:2] for m in _motions(sent[0])] == [("eyes.roll", True)]
    assert _motions(sent[0])[0][2] > 0.0, "the tag sits after 'Hm ', not at the chunk start"
    assert _motions(sent[1]) == [("eyes.roll", True, 0.0)]
    # chunk 3: carried "on" at 0.0, then its own "off" later in the chunk
    assert [m[:2] for m in _motions(sent[2])] == [("eyes.roll", True), ("eyes.roll", False)]
    assert _motions(sent[2])[1][2] > 0.0


def test_on_and_off_inside_one_chunk_do_not_collapse_to_zero_seconds(monkeypatch, tmp_path):
    sent = _run(monkeypatch, tmp_path, ["A [MOTION:head.tilt.left]bb[MOTION:head.tilt.left] cc dd."])
    on, off = _motions(sent[0])
    assert on[1] is True and off[1] is False and off[2] > on[2] > 0.0


def test_custom_event_keeps_its_position_and_kind(monkeypatch, tmp_path):
    sent = _run(monkeypatch, tmp_path, ["Ganz kurz. [CUSTOM:clip:Idle sway]Und weiter geht es hier."])
    custom = [e for e in sent[0] if e["type"] == "custom"]
    assert len(custom) == 1 and custom[0]["kind"] == "clip" and custom[0]["name"] == "Idle sway"
    assert 0.0 < custom[0]["at_seconds"] < 4.0
