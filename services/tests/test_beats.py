"""Tests for the BEAT mode POC (choreographer, registry, parsing, prompt)."""

from __future__ import annotations

import random
from pathlib import Path

import pytest

from chat_server.choreographer import Choreographer
from chat_server.utils import parse_llm_output
from process.llm_funcs.shared.beat_registry import (
    build_beat_prompt,
    load_asset_registry,
    load_beat_config,
)

ROOT = Path(__file__).resolve().parents[2]
VFX = {
    "particle": [
        {"id": "hearts_float", "label": "Hearts", "description": "floating hearts"},
        {"id": "sparkle_burst", "label": "Sparkle", "description": ""},
        {"id": "rain_drops", "label": "Rain", "description": ""},
    ],
    "avatar": [
        {"id": "blush_soft", "label": "Blush", "description": ""},
        {"id": "aura_glow", "label": "Glow", "description": ""},
    ],
    "scene": [{"id": "sunset_warm", "label": "Sunset", "description": ""}],
}
CUSTOM = {
    "clip": [{"name": "Shy glance away", "id": "a"}, {"name": "Smug smile", "id": "b"}],
    "sequence": [{"name": "Look, shock, shy", "id": "c"}],
}


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def make(seed=1, clock=None):
    cfg = load_beat_config(ROOT)
    return cfg, Choreographer(cfg, load_asset_registry(ROOT), rng=random.Random(seed), clock=clock or Clock())


def run(ch, cfg, text, **kw):
    p = parse_llm_output(text, beat_config=cfg)
    plan = ch.apply(p, vfx_catalog=VFX, custom_catalog=CUSTOM)
    return p, plan


def test_config_and_registry_load():
    cfg = load_beat_config(ROOT)
    assert cfg.enabled and 10 <= len(cfg.beats) <= 15
    assets = load_asset_registry(ROOT)
    assert {a.kind for a in assets} == {"pose", "clip", "sequence", "motion", "vfx"}
    for b in cfg.beats:  # every beat has at least a pose and a motion
        assert any(a.kind == "pose" and b in a.beats for a in assets), b
        assert any(a.kind == "motion" and b in a.beats for a in assets), b


def test_registry_poses_exist_on_disk():
    pose_dir = ROOT / "server_animation" / "poses"
    if not pose_dir.is_dir() or not any(pose_dir.glob("*.json")):
        pytest.skip("server_animation/poses not present in this checkout")
    poses = {p.stem for p in pose_dir.glob("*.json")}
    missing = {a.name for a in load_asset_registry(ROOT) if a.kind == "pose"} - poses
    assert not missing


def test_normalize_aliases():
    cfg = load_beat_config(ROOT)
    assert cfg.normalize(" Shy ") == "shy"
    assert cfg.normalize("bashful") == "shy"
    assert cfg.normalize("nonsense") is None


def test_parse_beat_tag_and_unknown_dropped():
    cfg = load_beat_config(ROOT)
    p = parse_llm_output("[BEAT:teasing] Hey you. [BEAT:nonsense] Hello.", beat_config=cfg)
    assert [e.name for e in p.script if e.kind == "beat"] == ["teasing"]
    assert "[" not in p.speak_text
    # beat mode off -> tag removed from the text, no event
    p2 = parse_llm_output("[BEAT:teasing] Hey you.")
    assert not p2.script and p2.speak_text == "Hey you."


def test_beat_expands_to_layers_without_beat_events_left():
    cfg, ch = make()
    p, plan = run(ch, cfg, "[EMOTION:happy 0.7] [BEAT:embarrassed] I... I missed you a little too.")
    kinds = {e.kind for e in p.script}
    assert "beat" not in kinds
    assert kinds & {"pose", "custom"}
    assert plan.source == "llm" and plan.beats == ["embarrassed"]


def test_one_body_leader_per_beat():
    cfg, ch = make()
    for seed in range(40):
        _, ch = make(seed)
        p, _ = run(ch, cfg, "[BEAT:surprised] What?! Really?")
        body = [e for e in p.script if e.kind in ("pose", "custom") and e.raw == "beat:surprised"]
        assert len(body) <= 1


def test_always_apply_enables_one_vfx_per_beat():
    cfg, _ = make()
    for seed in range(60):
        _, ch = make(seed)
        p, _ = run(
            ch, cfg, "[BEAT:tender] I like you so much. [BEAT:embarrassed] Really. [BEAT:laughing] Haha!"
        )
        assert sum(e.kind == "vfx" for e in p.script) >= 1


def test_always_apply_ignores_vfx_cooldown_across_replies():
    cfg = load_beat_config(ROOT)
    clock = Clock()
    ch = Choreographer(cfg, load_asset_registry(ROOT), rng=random.Random(3), clock=clock)
    first = None
    for _seed in range(200):
        ch.last_vfx_at = -1e9
        p, _ = run(ch, cfg, "[EMOTION:happy 0.9] [BEAT:tender] I care about you.")
        if any(e.kind == "vfx" for e in p.script):
            first = True
            break
    assert first
    for _ in range(30):  # immediately again -> always_apply keeps effects active
        p, _ = run(ch, cfg, "[EMOTION:happy 0.9] [BEAT:tender] I care about you.")
        assert any(e.kind == "vfx" for e in p.script)


def test_pose_held_then_released(monkeypatch):
    cfg = load_beat_config(ROOT)
    clock = Clock()
    ch = Choreographer(cfg, load_asset_registry(ROOT), rng=random.Random(2), clock=clock)
    monkeypatch.setitem(cfg.section("liveliness"), "every_sentence", False)
    ch.pose, ch.pose_since = "shy", clock.t
    clock.t += 100
    p, plan = run(ch, cfg, "Just a perfectly normal sentence.")
    assert any(e.kind == "pose" and e.name == "neutral" for e in p.script)
    assert ch.pose is None


def test_motions_are_paired_on_off():
    cfg, ch = make(5)
    p, _ = run(ch, cfg, "[BEAT:annoyed] Oh come on... you can't be serious. Really not!")
    ons = {}
    for e in p.script:
        if e.kind == "motion":
            ons[e.name] = ons.get(e.name, 0) + (1 if e.enabled else -1)
    assert ons and all(v == 0 for v in ons.values())


def test_no_same_asset_twice_in_a_row():
    cfg, ch = make(7)
    seen = []
    for _ in range(6):
        p, _ = run(ch, cfg, "[BEAT:shy] Um... hello.")
        poses = [e.name for e in p.script if e.kind == "pose"]
        seen.extend(poses)
    assert all(a != b for a, b in zip(seen, seen[1:], strict=False))


def test_text_patterns_without_any_beat():
    cfg, ch = make(4)
    p, plan = run(ch, cfg, "Hm, I don't know... what do you think? That's great!")
    names = {e.name for e in p.script if e.kind == "motion"}
    assert plan.patterns >= 2 and names


def test_density_regulator_fills_long_silence_only_with_micro_motions():
    cfg, ch = make(6)
    long_text = "This is a very long and calm sentence without any special punctuation at all " * 3
    p, plan = run(ch, cfg, long_text.strip() + ".")
    assert plan.max_gap_s <= 5.6, plan.to_dict()
    assert plan.micro >= 1


def test_not_everything_at_once():
    cfg, ch = make(8)
    p, _ = run(ch, cfg, "[BEAT:excited] Wow! That is unbelievable! Seriously?! I'm so happy!")
    gaze = [e for e in p.script if e.kind == "motion" and e.enabled and e.name.startswith("eyes")]
    # same layer never starts twice within the same instant
    assert len({round(e.percent, 1) for e in gaze}) == len(gaze)


def test_fallback_by_emotion_when_llm_forgot_beat():
    cfg, ch = make(9)
    p, plan = run(ch, cfg, "[EMOTION:sad 0.8] I'm so sorry for you.")
    assert plan.source == "fallback" and plan.beats == ["sad"]


def test_calm_emotion_no_fallback_beat():
    cfg, ch = make(9)
    _, plan = run(ch, cfg, "[EMOTION:calm 0.8] It is three o'clock.")
    assert plan.source == "none"


def test_always_apply_does_not_restrain_repeated_beats():
    cfg = load_beat_config(ROOT)
    clock = Clock()
    ch = Choreographer(cfg, load_asset_registry(ROOT), rng=random.Random(11), clock=clock)
    vfx = 0
    for _ in range(40):
        clock.t += 60
        p, _ = run(ch, cfg, "[EMOTION:happy 0.9] [BEAT:tender] I care about you.")
        vfx += sum(e.kind == "vfx" for e in p.script)
    assert vfx >= 40


def test_choreographer_failure_never_breaks_reply():
    cfg, ch = make()
    ch.assets = None  # type: ignore[assignment]
    p = parse_llm_output("[BEAT:teasing] Hey you.", beat_config=cfg)
    ch.apply(p)
    assert p.speak_text == "Hey you." and not any(e.kind == "beat" for e in p.script)


def test_prompt_is_short_and_has_no_vfx_list():
    cfg = load_beat_config(ROOT)
    text = build_beat_prompt(cfg)
    assert "[BEAT:" in text and len(text) < 1600
    assert "VFX:" not in text.replace("do NOT write VFX", "")


def test_output_format_in_beat_mode_has_no_vfx_motion_custom_sections():
    from process.llm_funcs.core.prompt_builder import _build_output_format

    t = _build_output_format([], None, None, None, beat_mode=True)
    assert "[VFX" not in t and "[MOTION:" not in t and "[CUSTOM:" not in t
    assert "[BEAT:" in t


def test_vfx_registry_resolves_against_real_catalog_fixture():
    """fixtures/vfx_catalog.json = the real ids of client/vfx (53 scene / 45 particle / 109 avatar)."""
    import json

    cat = json.loads((Path(__file__).parent / "fixtures" / "vfx_catalog.json").read_text(encoding="utf-8"))
    cfg, ch = make()
    for a in (a for a in ch.assets if a.kind == "vfx"):
        cands = ch._resolve(a, cat, {})
        assert cands, f"VFX line without any hit: {a.system} {a.match or a.name}"
        assert not any("backdrop" in c.name for c in cands if "backdrop" in a.exclude)
    for beat in cfg.beats:  # every beat has VFX in every system it should use at least avatar + particle
        for system in ("avatar", "particle"):
            assert any(a.kind == "vfx" and a.system == system and beat in a.beats for a in ch.assets), (
                beat,
                system,
            )


def test_registry_motions_exist_in_client_catalog():
    """Every motion name in asset_registry.yaml must be a block of MotionBlockController's CATALOG."""
    import re

    js = ROOT / "client" / "src" / "core" / "motionBlocks" / "constants.js"
    if not js.is_file():
        pytest.skip("client not present")
    src = js.read_text(encoding="utf-8")
    block = src[src.index("const CATALOG") : src.index("const EXPRESSION_ALIASES")]
    names = set(re.findall(r"'((?:eyes|head)\.[A-Za-z0-9_.]+)'", block))
    used = {a.name for a in load_asset_registry(ROOT) if a.kind == "motion"}
    assert used <= names, sorted(used - names)
    assert names <= used, sorted(names - used)
    for n in load_beat_config(ROOT).section("liveliness").get("micro_motions", []):
        assert n in names, n


def test_every_untagged_sentence_gets_a_pose_and_effects_from_each_system():
    import json

    catalog = json.loads(
        (Path(__file__).parent / "fixtures" / "vfx_catalog.json").read_text(encoding="utf-8")
    )
    cfg, ch = make(12)
    for _ in range(5):  # one TTS chunk per call, no beat tag at all
        parsed = parse_llm_output("It is three o'clock.", beat_config=cfg)
        plan = ch.apply(parsed, vfx_catalog=catalog)
        assert plan.source == "none"
        assert any(e.kind == "pose" for e in parsed.script)
        assert sorted(e.system for e in parsed.script if e.kind == "vfx") == ["avatar", "particle", "scene"]


def test_every_effect_of_the_catalog_has_a_beat():
    """Except backdrops and plain texture / sprite parts."""
    import json

    catalog = json.loads(
        (Path(__file__).parent / "fixtures" / "vfx_catalog.json").read_text(encoding="utf-8")
    )
    _, ch = make()
    for system in ("scene", "particle", "avatar"):
        used = {
            c.name
            for a in ch.assets
            if a.kind == "vfx" and a.system == system
            for c in ch._resolve(a, catalog, {})
        }
        missing = {e["id"] for e in catalog[system]} - used
        assert all(m.endswith("backdrop") or m.startswith(("texture_", "eye", "emote")) for m in missing), (
            missing
        )
