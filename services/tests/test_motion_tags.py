"""Tests for [MOTION:...] toggle tags (parser, config, prompt, history)."""

from chat_server.utils import parse_llm_output
from process.llm_funcs.shared.motion_tags import (
    MotionConfig,
    build_motion_prompt,
    load_motion_config,
)
from process.llm_funcs.shared.output_tags import strip_tags

CFG = MotionConfig({"eyes.roll": "rolls eyes", "head.tilt.left": "tilts head"})


def _motions(out):
    return [(e.name, e.enabled) for e in out.script if e.kind == "motion"]


def test_first_tag_enables_second_disables_third_enables():
    out = parse_llm_output(
        "Na [MOTION:eyes.roll]klar[MOTION:eyes.roll] doch [MOTION:eyes.roll]wirklich",
        motion_config=CFG,
    )
    assert _motions(out) == [("eyes.roll", True), ("eyes.roll", False), ("eyes.roll", True)]


def test_tags_removed_from_speech_and_positions_follow_text():
    out = parse_llm_output("AAAA[MOTION:eyes.roll]BBBB[MOTION:eyes.roll]CCCC", motion_config=CFG)
    assert out.speak_text == "AAAABBBBCCCC"
    pct = [e.percent for e in out.script]
    assert pct == [round(100 * 4 / 12, 6), round(100 * 8 / 12, 6)] or [round(p, 6) for p in pct] == [
        round(100 * 4 / 12, 6),
        round(100 * 8 / 12, 6),
    ]


def test_independent_toggle_per_name_and_case_insensitive():
    out = parse_llm_output(
        "[MOTION:Head.Tilt.Left]a[MOTION:eyes.roll]b[MOTION:head.tilt.left]c", motion_config=CFG
    )
    assert _motions(out) == [("head.tilt.left", True), ("eyes.roll", True), ("head.tilt.left", False)]


def test_unknown_motion_dropped_from_text_and_script():
    out = parse_llm_output("Hi [MOTION:head.spin]du", motion_config=CFG)
    assert out.speak_text == "Hi du" and _motions(out) == []


def test_limit_per_response():
    cfg = MotionConfig({"eyes.roll": ""}, max_tags_per_response=2)
    out = parse_llm_output("[MOTION:eyes.roll]a[MOTION:eyes.roll]b[MOTION:eyes.roll]c", motion_config=cfg)
    assert len(_motions(out)) == 2 and "[" not in out.speak_text


def test_streaming_state_carries_over_chunks():
    state = {}
    a = parse_llm_output("Hm [MOTION:eyes.roll]ja.", motion_config=CFG, motion_state=state)
    b = parse_llm_output("Nein[MOTION:eyes.roll] doch.", motion_config=CFG, motion_state=state)
    assert _motions(a) == [("eyes.roll", True)] and _motions(b) == [("eyes.roll", False)]


def test_strip_tags_removes_motion():
    assert strip_tags("a [MOTION:eyes.roll]b") == "a b"


def test_real_config_has_five_commented_motions():
    cfg = load_motion_config()
    assert set(cfg.motions) == {
        "eyes.roll",
        "head.turn.left",
        "head.turn.right",
        "head.tilt.left",
        "head.tilt.right",
    }
    assert all(c.strip() for c in cfg.motions.values())


def test_prompt_lists_names_comments_and_toggle_rule():
    p = build_motion_prompt(CFG)
    assert "eyes.roll - rolls eyes" in p and "FIRST" in p and "SECOND" in p
    assert "Do not use [MOTION" in build_motion_prompt(MotionConfig())


def test_history_strip_removes_motion():
    from process.llm_funcs.core.prompt_builder import PromptBuilderMixin

    assert PromptBuilderMixin._strip_control_tags("x [MOTION:eyes.roll] y") == "x y"
