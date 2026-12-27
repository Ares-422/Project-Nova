"""Tests for parsing/cleaning LLM output and sentence chunking."""

from chat_server.animation_match import match_animation
from chat_server.utils import parse_llm_output
from process.llm_funcs.shared.output_tags import clamp_intensity
from process.llm_funcs.shared.stream_chunker import stream_chunks
from process.llm_funcs.shared.vfx_catalog import pick_fallback_vfx


def test_emotion_tag_is_extracted_and_removed_from_speech():
    out = parse_llm_output("[EMOTION:happy 0.8] Hello world!")
    assert out.emotion == "happy"
    assert out.emotion_intensity == 0.8
    assert "[" not in out.speak_text and "EMOTION" not in out.speak_text
    assert out.speak_text.strip() == "Hello world!"


def test_invalid_emotion_label_is_ignored_but_tag_removed():
    out = parse_llm_output("[EMOTION:excited 0.9] hey")
    assert out.emotion is None
    assert out.speak_text.strip() == "hey"


def test_unknown_bracket_tokens_never_reach_tts():
    out = parse_llm_output("Hi [MCF] du [FOO:bar] da")
    assert "[" not in out.speak_text and "MCF" not in out.speak_text and "FOO" not in out.speak_text


def test_animation_tag_matches_known_animation():
    out = parse_llm_output(
        "Hello [ANIMATION:waving] you", known_animations=["gesture_waving", "gesture_dance"]
    )
    assert [(e.kind, e.name) for e in out.script] == [("animation", "gesture_waving")]
    assert 0 < out.script[0].percent < 100


def test_plain_text_passes_through():
    out = parse_llm_output("Plain text.")
    assert out.speak_text == "Plain text."
    assert out.script == [] and out.emotion is None


def test_question_fallback_is_content_aware():
    catalog = {
        "scene": [{"id": "scene-vfx-emotion-curiosity", "label": "Curiosity", "description": ""}],
        "particle": [{"id": "question-orbit", "label": "Question Orbit", "description": ""}],
        "avatar": [{"id": "question_mark", "label": "Question Mark", "description": ""}],
    }

    chosen = pick_fallback_vfx(
        "calm",
        catalog,
        context="How do you feel?",
    )
    assert chosen is not None
    expected = {
        "scene": "scene-vfx-emotion-curiosity",
        "particle": "question-orbit",
        "avatar": "question_mark",
    }
    assert chosen == (chosen[0], expected[chosen[0]])


def test_clamp_intensity_bounds():
    assert clamp_intensity(5) == 1.0
    assert clamp_intensity(-1) == 0.1


def test_stream_chunks_splits_at_sentences_and_keeps_everything():
    tokens = ["Hello the", "re. How are", " you today? I am", " fine and you!"]
    chunks = list(stream_chunks(iter(tokens)))
    assert chunks[0] == "Hello there."
    assert " ".join(chunks).replace("  ", " ") == "Hello there. How are you today? I am fine and you!"


def test_stream_chunks_never_splits_inside_open_tag():
    chunks = list(stream_chunks(iter(["This is a long sentence. [EMOTION:", "happy 0.5] And onwards."])))
    assert all(c.count("[") == c.count("]") for c in chunks)


def test_match_animation_exact_and_no_match():
    names = ["gesture_waving", "gesture_dance"]
    assert match_animation("waving", names) == "gesture_waving"
    assert match_animation("qqqqzzzz", names) is None
    assert match_animation("qqqqzzzz", names, fallback="gesture_dance") == "gesture_dance"


# ── Drama-3 stage directions & word tags ─────────────────────────────────────


def test_drama3_direction_cues_are_kept_for_tts_but_removed_from_spoken_text():
    out = parse_llm_output(
        "[EMOTION:happy 0.8][EXPRESSION:happy 0.7][warm, affectionate and playful] Hey you! "
        "I missed you [soft giggle, teasing tone] a lot."
    )
    assert out.speak_text == "Hey you! I missed you a lot."
    assert out.tts_text == (
        "[warm, affectionate and playful] Hey you! I missed you [soft giggle, teasing tone] a lot."
    )
    assert out.emotion == "happy"


def test_cues_do_not_shift_script_positions():
    with_cue = parse_llm_output("Hello there. [soft giggle, teasing tone] [EXPRESSION:sad 0.5]Goodbye now.")
    without = parse_llm_output("Hello there. [EXPRESSION:sad 0.5]Goodbye now.")
    assert with_cue.speak_text == without.speak_text
    assert with_cue.script[0].percent == without.script[0].percent


def test_word_tags_stay_in_tts_text_only():
    out = parse_llm_output("I'm fine. <whisper>Go on without me.</whisper> Really.")
    assert out.speak_text == "I'm fine. Go on without me. Really."
    assert out.tts_text == "I'm fine. <whisper>Go on without me.</whisper> Really."


def test_unbalanced_word_tags_are_repaired():
    out = parse_llm_output("Ok </soft> now <whisper>listen <slow>closely")
    assert out.tts_text == "Ok now <whisper>listen </whisper><slow>closely</slow>"
    assert "<" not in out.speak_text


def test_unknown_single_word_tags_are_not_forwarded_as_drama3_directions():
    out = parse_llm_output("Hi [MCF] [note] [system message] there [FOO:bar] [0.8] you.")
    assert out.speak_text == "Hi there you."
    assert out.tts_text == "Hi there you."


def test_simple_sound_cues_are_allowed_as_single_word():
    out = parse_llm_output("Well [sigh] fine.")
    assert out.tts_text == "Well [sigh] fine."
    assert out.speak_text == "Well fine."


def test_direction_count_is_capped():
    text = " ".join(f"[soft tone {i}x] word." for i in range(10)).replace("x", "a")
    out = parse_llm_output(text)
    assert out.tts_text.count("[") == 6


def test_cue_only_reply_has_nothing_to_speak():
    out = parse_llm_output("[EMOTION:calm 0.6][soft giggle, teasing tone]")
    assert out.speak_text == "" and out.tts_text == ""


def test_plain_reply_without_any_tag_keeps_tts_text():
    out = parse_llm_output("Plain text.")
    assert out.tts_text == "Plain text."


def test_stream_chunks_never_splits_inside_drama3_xml_tag():
    tokens = ["Hello there. <whis", "per>Come closer. I have", " a secret.</whis", "per> Did you hear me?"]
    chunks = list(stream_chunks(iter(tokens)))
    for chunk in chunks:
        assert chunk.count("<whisper>") == chunk.count("</whisper>")
    assert "".join(chunks).replace(" ", "") == "".join(tokens).replace(" ", "")


def test_stream_chunks_does_not_hold_back_text_before_an_open_word_tag():
    tokens = ["Hello there my friend. ", "<whisper>Come closer", " and listen."]
    chunks = list(stream_chunks(iter(tokens)))
    assert chunks[0] == "Hello there my friend."
