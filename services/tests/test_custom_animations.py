"""Tests for [CUSTOM:...] tags (catalog, matching, parser, prompt, payload) and the
position of [MOTION:...] events in the script payload."""

import json
from pathlib import Path

from chat_server.custom_anim_match import match_custom, split_custom_query
from chat_server.models import ScriptEvent
from chat_server.utils import parse_llm_output
from process.llm_funcs.shared.custom_anim_catalog import (
    MAX_CUSTOM_TAGS_PER_REPLY,
    build_custom_animation_prompt,
    empty_custom_catalog,
    load_custom_animation_catalog,
)
from process.llm_funcs.shared.output_tags import strip_tags

CATALOG = {
    "clip": [
        {
            "name": "Curious look-around",
            "id": "curious_look_around",
            "description": "looks left and right",
            "loop": False,
        },
        {"name": "Shock, then composure", "id": "shock_then_composure", "description": "", "loop": False},
        {"name": "Idle sway", "id": "idle_sway", "description": "slow sway", "loop": True},
    ],
    "sequence": [
        {
            "name": "Look, shock, shy",
            "id": "look_shock_shy",
            "description": "three clips",
            "loop": False,
            "steps": ["Curious look-around", "Shock, then composure"],
        },
    ],
}


def _customs(out):
    return [(e.custom_kind, e.name) for e in out.script if e.kind == "custom"]


# ----------------------------------------------------------------- parsing


def test_typed_tag_resolves_and_is_removed_from_speech():
    out = parse_llm_output("Oh [CUSTOM:sequence:Look, shock, shy]wow", custom_catalog=CATALOG)
    assert _customs(out) == [("sequence", "Look, shock, shy")]
    assert out.speak_text == "Oh wow"


def test_untyped_and_case_insensitive_tag():
    out = parse_llm_output("[custom:curious LOOK-around]Hm", custom_catalog=CATALOG)
    assert _customs(out) == [("clip", "Curious look-around")]


def test_tag_position_follows_text():
    out = parse_llm_output("AAAA[CUSTOM:clip:Idle sway]BBBB", custom_catalog=CATALOG)
    assert [round(e.percent, 3) for e in out.script if e.kind == "custom"] == [50.0]


def test_unknown_name_is_dropped_without_leaking_into_text():
    out = parse_llm_output("Hi [CUSTOM:clip:Backflip of doom]du", custom_catalog=CATALOG)
    assert _customs(out) == [] and out.speak_text == "Hi du"


def test_no_catalog_drops_tags():
    out = parse_llm_output("Hi [CUSTOM:clip:Idle sway]du")
    assert _customs(out) == [] and out.speak_text == "Hi du"


def test_limit_per_response():
    text = "".join(f"[CUSTOM:clip:Idle sway]x{i}" for i in range(MAX_CUSTOM_TAGS_PER_REPLY + 2))
    out = parse_llm_output(text, custom_catalog=CATALOG)
    assert len(_customs(out)) == MAX_CUSTOM_TAGS_PER_REPLY and "[" not in out.speak_text


def test_mislabelled_type_is_still_understood():
    assert match_custom("Look, shock, shy", CATALOG, kind="clip") == ("sequence", "Look, shock, shy")


def test_requested_type_wins_on_equal_names():
    cat = {
        "clip": [{"name": "Wave", "id": "wave"}],
        "sequence": [{"name": "Wave", "id": "wave_seq", "steps": ["Wave"]}],
    }
    assert match_custom("Wave", cat, kind="clip") == ("clip", "Wave")
    assert match_custom("Wave", cat, kind="sequence") == ("sequence", "Wave")
    assert match_custom("Wave", cat) == ("sequence", "Wave")


def test_split_custom_query():
    assert split_custom_query("sequence:Look, shock, shy") == ("sequence", "Look, shock, shy")
    assert split_custom_query("Clips: Idle sway") == ("clip", "Idle sway")
    assert split_custom_query("Plan: B") == (None, "Plan: B")
    assert split_custom_query("clip:") == (None, "clip:")


def test_match_by_file_id_and_typo_but_not_by_unrelated_text():
    assert match_custom("shock_then_composure", CATALOG) == ("clip", "Shock, then composure")
    assert match_custom("Curious look arround", CATALOG) == ("clip", "Curious look-around")
    assert match_custom("wave hello", CATALOG) is None
    assert match_custom("", CATALOG) is None and match_custom("x", empty_custom_catalog()) is None


def test_embedder_stage_is_used():
    class Fake:
        def encode(self, texts):
            # query and the 2nd candidate point in the same direction
            return [[1.0, 0.0], [0.0, 1.0], [1.0, 0.1], [0.0, 1.0], [0.0, 1.0]][: len(texts)]

    assert match_custom("anxious flinch", CATALOG, kind="clip", embedder=Fake()) == (
        "clip",
        "Shock, then composure",
    )


def test_motion_and_custom_together_keep_independent_state():
    from process.llm_funcs.shared.motion_tags import MotionConfig

    cfg = MotionConfig({"eyes.roll": ""})
    state = {}
    out = parse_llm_output(
        "[MOTION:eyes.roll]a[CUSTOM:clip:Idle sway]b[MOTION:eyes.roll]c",
        motion_config=cfg,
        motion_state=state,
        custom_catalog=CATALOG,
    )
    assert [(e.kind, e.name) for e in out.script] == [
        ("motion", "eyes.roll"),
        ("custom", "Idle sway"),
        ("motion", "eyes.roll"),
    ]
    assert state == {"eyes.roll": False}


def test_strip_tags_removes_custom():
    assert strip_tags("a [CUSTOM:sequence:Look, shock, shy]b") == "a b"


# ----------------------------------------------------------------- payload


def test_payload_shapes():
    base = ScriptEvent(kind="expression", name="happy", percent=10.0, intensity=0.5).to_payload(1.0)
    assert base == {
        "type": "expression",
        "name": "happy",
        "at_seconds": 1.0,
        "intensity": 0.5,
        "system": None,
    }
    motion = ScriptEvent(kind="motion", name="eyes.roll", percent=0, enabled=False).to_payload(0.0)
    assert motion["enabled"] is False
    custom = ScriptEvent(kind="custom", name="Idle sway", percent=0, custom_kind="clip").to_payload(2.5)
    assert custom["kind"] == "clip" and custom["type"] == "custom" and custom["at_seconds"] == 2.5


# ----------------------------------------------------------------- catalog


def _write(path: Path, data: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


def test_catalog_loading_priority_and_filtering(tmp_path):
    bundled = tmp_path / "client" / "src" / "animations_custom"
    server = tmp_path / "server_animation"
    _write(
        bundled / "clips" / "a.json", {"name": "Wave", "duration": 2, "channels": {"bone.rightHand.z": []}}
    )
    _write(
        server / "clips" / "wave_new.json",
        {"name": "Wave", "description": "  big   friendly wave ", "duration": 1.5, "loop": True},
    )
    _write(
        server / "clips" / "shy.json",
        {
            "name": "Shy",
            "channels": {"bone.head.x": [], "emotion.happy": []},
            "blocks": [{"name": "head.nod"}],
        },
    )
    (server / "clips" / "broken.json").write_text("{nope", encoding="utf-8")
    (server / "clips" / ".tmp.json").write_text("{}", encoding="utf-8")
    _write(
        server / "sequences" / "s.json",
        {"name": "Greeting", "steps": [{"clip": "Wave"}, {"clip": "Ghost"}, {"clip": "Shy"}]},
    )
    _write(server / "sequences" / "empty.json", {"name": "Only ghosts", "steps": [{"clip": "Ghost"}]})

    cat = load_custom_animation_catalog(tmp_path)

    clips = {c["name"]: c for c in cat["clip"]}
    assert set(clips) == {"Wave", "Shy"}
    assert clips["Wave"]["description"] == "big friendly wave"  # server file wins, whitespace tidied
    assert clips["Wave"]["loop"] is True and clips["Wave"]["duration"] == 1.5
    assert "head" in clips["Shy"]["description"] and "happy" in clips["Shy"]["description"]
    assert [s["name"] for s in cat["sequence"]] == ["Greeting"]
    assert cat["sequence"][0]["steps"] == ["Wave", "Shy"]  # missing clip dropped
    assert "Wave > Shy" in cat["sequence"][0]["description"]


def test_catalog_missing_folders_is_empty(tmp_path):
    assert load_custom_animation_catalog(tmp_path) == empty_custom_catalog()


def test_real_bundled_sequence_without_clips_is_skipped():
    root = Path(__file__).resolve().parents[2]
    cat = load_custom_animation_catalog(root)
    # look_shock_shy references clips that are not part of the archive -> not offered to the LLM
    assert all(entry["steps"] for entry in cat["sequence"])


# ------------------------------------------------------------------ prompt


def test_prompt_lists_names_and_rules():
    p = build_custom_animation_prompt(CATALOG)
    assert "[CUSTOM:sequence:Look, shock, shy]" in p
    assert "Look, shock, shy - three clips" in p
    assert "Idle sway - slow sway (repeats until the end of the reply)" in p
    assert f"at most {MAX_CUSTOM_TAGS_PER_REPLY}" in p
    assert "Do not use [CUSTOM" in build_custom_animation_prompt(empty_custom_catalog())
    assert "Do not use [CUSTOM" in build_custom_animation_prompt(None)


def test_prompt_builder_includes_both_sections():
    from process.llm_funcs.core.prompt_builder import _build_output_format
    from process.llm_funcs.shared.motion_tags import MotionConfig

    p = _build_output_format([], {}, MotionConfig({"eyes.roll": "rolls eyes"}), CATALOG)
    assert "eyes.roll - rolls eyes" in p and "Idle sway" in p
    p2 = _build_output_format([], {}, MotionConfig(), None)
    assert "Do not use [MOTION" in p2 and "Do not use [CUSTOM" in p2


def test_history_strip_removes_custom():
    from process.llm_funcs.core.prompt_builder import PromptBuilderMixin

    assert PromptBuilderMixin._strip_control_tags("x [CUSTOM:clip:Idle sway] y") == "x y"
